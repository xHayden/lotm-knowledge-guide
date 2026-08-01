#!/usr/bin/env node
// Diagnostic: find entity KIND mischaracterizations in the reader corpus.
//
// The extractor assigns each entity a `kind` (entities.internal_kind_hint). It is
// frequently wrong or `unknown` — "Loen Kingdom"/"Solomon Empire"/"Sailor" land
// in `unknown`, "Feysac Empire" in `organization`, "Spectator" (a Sequence name)
// in `potion`. This tool flags candidates deterministically so we can (a) surface
// a correct reader category and (b) sharpen the extraction prompt.
//
// It is a DETECTOR, not an auto-fixer: it reports, it never writes. Two classes:
//   1. name-signal mismatch — a name lexically implies a kind the entity is not.
//   2. unresolved unknown   — kind=unknown with no lexical signal (needs review).
//
//   node scripts/audit-entity-kinds.mjs            # human report
//   node scripts/audit-entity-kinds.mjs --json     # machine-readable
//   DATABASE_URL=... node scripts/audit-entity-kinds.mjs

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    for (const file of [".env.local", ".env"]) {
      const match = readFileSync(file, "utf8").match(/^DATABASE_URL=(.+)$/mu);
      if (match) return match[1].trim().replace(/^["']|["']$/gu, "");
    }
  } catch {
    /* fall through */
  }
  return "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
}

// Name pattern -> the kinds that name is consistent with. If the stored kind is
// outside the union of every matched rule's `expect`, it is a mischaracterization
// and `suggest` is the best guess. Order-independent; a name may match several.
const RULES = [
  {
    id: "nation",
    re: /\b(?:kingdoms?|empires?|republics?|principalit(?:y|ies)|federations?|dominions?|realms?|nations?)\b/iu,
    expect: ["place"],
    suggest: "place",
  },
  {
    id: "language",
    re: /\b(?:language|tongue|dialect)\b/iu,
    expect: ["language"],
    suggest: "language",
  },
  {
    id: "sequence-number",
    re: /\bsequence\s*\d/iu,
    expect: ["sequence"],
    suggest: "sequence",
  },
  {
    id: "potion",
    re: /\b(?:potion|concoction)\b/iu,
    expect: ["potion", "recipe"],
    suggest: "potion",
  },
  {
    id: "recipe-formula",
    re: /\b(?:recipe|formula)\b/iu,
    expect: ["recipe", "potion", "document"],
    suggest: "recipe",
  },
  {
    id: "ritual",
    re: /\britual\b/iu,
    expect: ["ritual"],
    suggest: "ritual",
  },
  {
    id: "organization",
    re: /\b(?:church|order|association|company|society|guild|clan|corps|bureau|committee|council|ministry|department|faction|cult|brotherhood|sisterhood)\b/iu,
    expect: ["organization"],
    suggest: "organization",
  },
  {
    id: "school",
    re: /\b(?:university|college|academy|institute|school)\b/iu,
    expect: ["organization", "place"],
    suggest: "organization",
  },
  {
    id: "place-feature",
    re: /\b(?:castle|manor|palace|cathedral|chapel|abbey|tavern|inn|bakery|street|avenue|road|lane|district|square|market|harbou?r|port|dock|bridge|tower|villa|mansion|sanatorium|asylum|hospital|prison|cemetery|graveyard|island|mountain|river|lake|forest|valley|city|township|village|county|province|region|continent|borough|estate)\b/iu,
    expect: ["place"],
    suggest: "place",
  },
  {
    id: "document",
    re: /\b(?:book|tome|scroll|journal|diary|notebook|manuscript|codex|register|ledger|gazette|newspaper|almanac|dictionary|encyclopedia|letter|note|notes|report|dynasty|records?)\b/iu,
    expect: ["document"],
    suggest: "document",
  },
  {
    id: "creature",
    re: /\b(?:hound|foxhound|retriever|wolf|serpent|hydra|beast|creature|monster|demon|dragon|spider|rat|crow|raven)\b/iu,
    expect: ["creature", "species", "mythical_figure", "deity"],
    suggest: "creature",
  },
  {
    id: "deity",
    re: /\b(?:god|goddess|deity|thearch|almighty)\b|\blord of\b/iu,
    expect: ["deity", "mythical_figure", "organization"],
    suggest: "deity",
  },
];

// A calendar/time word entity — measurement, never anything else.
const TIME_RE =
  /^(?:january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|day|week|month|year|hour|minute|second|morning|afternoon|evening|night|dawn|dusk|season|spring|summer|autumn|winter|decade|century)s?$/iu;

const COIN_WORDS =
  /^(?:penny|pennies|pence|halfpence|halfpenny|farthing|shilling|pound|soli|sol|crown|guinea|threepence|sixpence)s?$/iu;
const COIN_QUALIFIER =
  /^(?:copper|gold|silver|bronze|half|quarter|one|two|three|four|five|six|seven|eight|nine|ten|dozen|the|a|an|[0-9]+)$/iu;

// Whole-name currency denomination ("five pence", "gold pound") — NOT a surname
// like "Guinea" inside "Mrs. Guinea" or a food weight like "pound of mutton".
function isCurrencyName(name) {
  const tokens = name.toLowerCase().split(" ").filter(Boolean);
  if (!tokens.some((t) => COIN_WORDS.test(t))) return false;
  return tokens.every((t) => COIN_WORDS.test(t) || COIN_QUALIFIER.test(t));
}

// Rules keyed to geography/money that must not fire on a person (surname
// collisions: "Audrey Hall" -> place, "Mrs. Guinea" -> currency).
const NON_PERSON_RULES = new Set([
  "nation",
  "place-feature",
  "school",
  "organization",
]);

const norm = (value) =>
  value.normalize("NFKC").replace(/\s+/gu, " ").trim();

function analyse(entity) {
  const names = entity.names ?? [];
  const isPerson = entity.kind === "person";
  const matched = new Map(); // ruleId -> { rule, name }
  for (const rawName of names) {
    const name = norm(rawName);
    if (TIME_RE.test(name.toLowerCase())) {
      matched.set("time", {
        rule: { id: "time", expect: ["measurement"], suggest: "measurement" },
        name,
      });
    }
    if (isCurrencyName(name)) {
      matched.set("currency", {
        rule: { id: "currency", expect: ["currency"], suggest: "currency" },
        name,
      });
    }
    for (const rule of RULES) {
      if (isPerson && NON_PERSON_RULES.has(rule.id)) continue;
      if (rule.re.test(name) && !matched.has(rule.id)) {
        matched.set(rule.id, { rule, name });
      }
    }
  }
  if (matched.size === 0) {
    // No lexical signal. Only interesting if the extractor also gave up.
    return entity.kind === "unknown"
      ? { kind: "unresolved-unknown", suggestions: [], rules: [] }
      : null;
  }
  const allowed = new Set();
  for (const { rule } of matched.values()) {
    for (const k of rule.expect) allowed.add(k);
  }
  if (allowed.has(entity.kind)) return null; // consistent — no finding
  const suggestions = [...new Set([...matched.values()].map((m) => m.rule.suggest))];
  return {
    kind: entity.kind === "unknown" ? "unknown-with-signal" : "wrong-kind",
    suggestions,
    rules: [...matched.keys()],
  };
}

function main() {
  const asJson = process.argv.includes("--json");
  const sql = `
    with edges as (
      select subject_entity_id eid from knowledge.relationship_observations where publication_state='published'
      union all select object_entity_id from knowledge.relationship_observations where publication_state='published' and object_entity_id is not null
      union all select subject_entity_id from knowledge.structured_observations where publication_state='published'
      union all select related_entity_id from knowledge.structured_observations where publication_state='published' and related_entity_id is not null
    ), deg as (select eid, count(*) c from edges group by eid)
    select coalesce(json_agg(row_to_json(t)), '[]') from (
      select e.id, e.internal_kind_hint as kind, coalesce(d.c, 0) as degree,
        (select array_agg(distinct nn.display_name)
           from knowledge.entity_names nn
          where nn.entity_id = e.id and nn.publication_state='published'
            and nn.name_kind in ('name','provisional','alias','title')) as names
      from knowledge.entities e
      left join deg d on d.eid = e.id
      where exists (select 1 from knowledge.entity_names n
                    where n.entity_id = e.id and n.publication_state='published')
    ) t`;
  const raw = execFileSync(
    "psql",
    [databaseUrl(), "-tAc", sql],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  const entities = JSON.parse(raw || "[]");

  const findings = [];
  for (const entity of entities) {
    const result = analyse(entity);
    if (!result) continue;
    findings.push({
      heading: (entity.names ?? [])[0] ?? "(unnamed)",
      names: entity.names ?? [],
      storedKind: entity.kind,
      degree: entity.degree,
      ...result,
    });
  }
  findings.sort(
    (a, b) => b.degree - a.degree || a.heading.localeCompare(b.heading),
  );

  if (asJson) {
    process.stdout.write(JSON.stringify({ count: findings.length, findings }, null, 2));
    return;
  }

  const buckets = {
    "wrong-kind": [],
    "unknown-with-signal": [],
    "unresolved-unknown": [],
  };
  for (const f of findings) buckets[f.kind].push(f);
  const title = {
    "wrong-kind": "WRONG KIND (name signal contradicts stored kind)",
    "unknown-with-signal": "UNKNOWN but name has a clear signal",
    "unresolved-unknown": "UNKNOWN with no lexical signal (manual review)",
  };
  console.error(
    `Scanned ${entities.length} published entities · ${findings.length} findings\n`,
  );
  for (const key of Object.keys(buckets)) {
    const list = buckets[key];
    if (list.length === 0) continue;
    console.error(`\n## ${title[key]}  (${list.length})`);
    for (const f of list) {
      const suggest = f.suggestions.length
        ? ` -> ${f.suggestions.join("/")}`
        : "";
      const rules = f.rules.length ? `  [${f.rules.join(",")}]` : "";
      console.error(
        `  ${f.storedKind.padEnd(13)} ${f.heading}${suggest}  (deg ${f.degree})${rules}`,
      );
    }
  }
}

main();
