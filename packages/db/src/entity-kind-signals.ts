import { entityKindValues, type EntityKind } from "./domain";

// Deterministic entity-kind inference from designation strings. Zero model
// calls: pure regex over names. Two consumers share these rules so they never
// drift — the ingest write-time kind correction (fixes the stored kind before
// publish) and the audit tool (scripts/audit-entity-kinds.ts).
//
// A rule fires when a name matches; `expect` are the kinds that name is
// consistent with, `suggest` is the best correction. High-confidence rules are
// lexically unambiguous and may override ANY stored kind; the rest only rescue
// an `unknown`/`other` kind, so a surname collision ("Audrey Hall" -> place)
// can never re-kind a real person.

interface KindRule {
  id: string;
  re: RegExp;
  expect: EntityKind[];
  suggest: EntityKind;
}

const RULES: KindRule[] = [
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
    // "dynasty" was once listed here and wrongly promoted ruling houses
    // ("Tudor Dynasty") to document; a dynasty name carries no document
    // signal, so it falls through to the model's kind.
    re: /\b(?:book|tome|scroll|journal|diary|notebook|manuscript|codex|register|ledger|gazette|newspaper|almanac|dictionary|encyclopedia|letter|note|notes|report|records?)\b/iu,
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

const TIME_RE =
  /^(?:january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|day|week|month|year|hour|minute|second|morning|afternoon|evening|night|dawn|dusk|season|spring|summer|autumn|winter|decade|century)s?$/iu;

const COIN_WORDS =
  /^(?:penny|pennies|pence|halfpence|halfpenny|farthing|shilling|pound|soli|sol|crown|guinea|threepence|sixpence)s?$/iu;
const COIN_QUALIFIER =
  /^(?:copper|gold|silver|bronze|half|quarter|one|two|three|four|five|six|seven|eight|nine|ten|dozen|the|a|an|[0-9]+)$/iu;

// Whole-name currency denomination ("five pence", "gold pound"), never a surname
// ("Mrs. Guinea") or a food weight ("pound of mutton").
function isCurrencyName(name: string): boolean {
  const tokens = name.toLowerCase().split(" ").filter(Boolean);
  if (!tokens.some((token) => COIN_WORDS.test(token))) return false;
  return tokens.every(
    (token) => COIN_WORDS.test(token) || COIN_QUALIFIER.test(token),
  );
}

// Lexically unambiguous rules — safe to override any stored kind.
const HIGH_CONFIDENCE = new Set([
  "nation",
  "language",
  "sequence-number",
  "currency",
  "time",
]);

// Geography/money rules must not fire on a person (surname collisions).
const NON_PERSON_RULES = new Set([
  "nation",
  "place-feature",
  "school",
  "organization",
  "currency",
]);

export interface KindSignal {
  ruleId: string;
  suggest: EntityKind;
  expect: EntityKind[];
  name: string;
}

const norm = (value: string) =>
  value.normalize("NFKC").replace(/\s+/gu, " ").trim();

/**
 * Every kind signal a set of designation names fires. `currentKind` only gates
 * the person surname-collision suppression; pass it when known.
 */
export function matchKindSignals(
  names: readonly string[],
  currentKind?: string | null,
): KindSignal[] {
  const isPerson = currentKind === "person";
  const byRule = new Map<string, KindSignal>();
  for (const rawName of names) {
    const name = norm(rawName);
    if (!name) continue;
    if (!byRule.has("time") && TIME_RE.test(name.toLowerCase())) {
      byRule.set("time", {
        ruleId: "time",
        suggest: "measurement",
        expect: ["measurement"],
        name,
      });
    }
    if (!byRule.has("currency") && !isPerson && isCurrencyName(name)) {
      byRule.set("currency", {
        ruleId: "currency",
        suggest: "currency",
        expect: ["currency"],
        name,
      });
    }
    for (const rule of RULES) {
      if (byRule.has(rule.id)) continue;
      if (isPerson && NON_PERSON_RULES.has(rule.id)) continue;
      if (rule.re.test(name)) {
        byRule.set(rule.id, {
          ruleId: rule.id,
          suggest: rule.suggest,
          expect: rule.expect,
          name,
        });
      }
    }
  }
  return [...byRule.values()];
}

/**
 * The deterministic write-time correction. A high-confidence signal overrides
 * any stored kind; otherwise a lower-confidence signal only rescues an
 * `unknown`/`other` kind (and only when it does not already agree). Returns the
 * stored kind unchanged when no correction applies.
 */
export function correctEntityKind(
  names: readonly string[],
  currentKind: string | null | undefined,
): EntityKind {
  const current: EntityKind = (entityKindValues as readonly string[]).includes(
    currentKind ?? "",
  )
    ? (currentKind as EntityKind)
    : "unknown";
  const signals = matchKindSignals(names, current);
  if (signals.length === 0) return current;
  const high = signals.find((signal) => HIGH_CONFIDENCE.has(signal.ruleId));
  if (high) return high.suggest;
  if (current === "unknown" || current === "other") {
    if (signals.some((signal) => signal.expect.includes(current))) {
      return current;
    }
    return signals[0].suggest;
  }
  return current;
}
