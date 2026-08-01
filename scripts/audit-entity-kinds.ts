// Diagnostic: find entity KIND mischaracterizations in the reader corpus.
//
// The extractor assigns each entity a `kind` (entities.internal_kind_hint). It
// is frequently wrong or `unknown` — nations land in `unknown`/`organization`,
// Sequence names ("Sailor", "Spectator") in `unknown`/`potion`, the Tarot titles
// ("Justice", "The Hanged Man") in `unknown`. This tool flags candidates
// deterministically using the SAME rules the ingest write-time correction
// applies (@lotm/db entity-kind-signals), so the two never drift.
//
// It reports, it never writes. Two classes: a name signal contradicting the
// stored kind, and the unresolved-`unknown` pile that needs judgement.
//
//   node --import tsx scripts/audit-entity-kinds.ts          # human report
//   node --import tsx scripts/audit-entity-kinds.ts --json   # machine-readable
//   DATABASE_URL=... node --import tsx scripts/audit-entity-kinds.ts

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { matchKindSignals } from "../packages/db/src/entity-kind-signals.ts";

function databaseUrl(): string {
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

interface EntityRow {
  id: string;
  kind: string;
  degree: number;
  names: string[] | null;
}

interface Finding {
  heading: string;
  storedKind: string;
  degree: number;
  bucket: "wrong-kind" | "unknown-with-signal" | "unresolved-unknown";
  suggestions: string[];
  rules: string[];
}

function analyse(entity: EntityRow): Omit<Finding, "heading" | "storedKind" | "degree"> | null {
  const names = entity.names ?? [];
  const signals = matchKindSignals(names, entity.kind);
  if (signals.length === 0) {
    return entity.kind === "unknown"
      ? { bucket: "unresolved-unknown", suggestions: [], rules: [] }
      : null;
  }
  const allowed = new Set(signals.flatMap((s) => s.expect));
  if (allowed.has(entity.kind as never)) return null; // consistent
  return {
    bucket: entity.kind === "unknown" ? "unknown-with-signal" : "wrong-kind",
    suggestions: [...new Set(signals.map((s) => s.suggest))],
    rules: signals.map((s) => s.ruleId),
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
  const raw = execFileSync("psql", [databaseUrl(), "-tAc", sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const entities = JSON.parse(raw || "[]") as EntityRow[];

  const findings: Finding[] = [];
  for (const entity of entities) {
    const result = analyse(entity);
    if (!result) continue;
    findings.push({
      heading: (entity.names ?? [])[0] ?? "(unnamed)",
      storedKind: entity.kind,
      degree: entity.degree,
      ...result,
    });
  }
  findings.sort((a, b) => b.degree - a.degree || a.heading.localeCompare(b.heading));

  if (asJson) {
    process.stdout.write(JSON.stringify({ count: findings.length, findings }, null, 2));
    return;
  }

  const title: Record<Finding["bucket"], string> = {
    "wrong-kind": "WRONG KIND (name signal contradicts stored kind)",
    "unknown-with-signal": "UNKNOWN but name has a clear signal",
    "unresolved-unknown": "UNKNOWN with no lexical signal (manual review)",
  };
  console.error(`Scanned ${entities.length} published entities · ${findings.length} findings\n`);
  for (const bucket of Object.keys(title) as Finding["bucket"][]) {
    const list = findings.filter((f) => f.bucket === bucket);
    if (list.length === 0) continue;
    console.error(`\n## ${title[bucket]}  (${list.length})`);
    for (const f of list) {
      const suggest = f.suggestions.length ? ` -> ${f.suggestions.join("/")}` : "";
      const rules = f.rules.length ? `  [${f.rules.join(",")}]` : "";
      console.error(
        `  ${f.storedKind.padEnd(13)} ${f.heading}${suggest}  (deg ${f.degree})${rules}`,
      );
    }
  }
}

main();
