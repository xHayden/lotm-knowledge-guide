// Pre-warm the entity-digest cache: status + Summary for every visible article
// at its latest milestone.
//
// Digests otherwise generate lazily — the first visit to an article schedules
// background generation and shows nothing. On an actively-advancing corpus
// that means most articles have no Summary until their second visit. This
// walks every article the way the pages would, so browsing is warm.
//
// Re-runnable: fresh digests are skipped (same input hash), stale ones
// regenerate, new milestones fill in. Safe beside a live ingest run (writes
// only reader.entity_digests).
//
//   pnpm digests:backfill

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..");
for (const file of [resolve(repoRoot, ".env.local"), resolve(repoRoot, ".env")]) {
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (match && process.env[match[1]!] === undefined) {
        process.env[match[1]!] = match[2]!.replace(/^["']|["']$/gu, "");
      }
    }
  } catch {
    // Optional files.
  }
}

// Imported AFTER the env is assembled: these modules read configuration at
// load through the import.meta.env ?? process.env fallback.
const { getAllReaderTopics, getEntityPage, resolveReaderScope } = await import(
  "../packages/db/src/index.ts"
);
const { db } = await import("../src/lib/database.ts");
const { articleMilestones, ensureEntityDigest, entityDigestEnabled } =
  await import("../src/lib/entity-digest.ts");

if (!entityDigestEnabled()) {
  process.stderr.write(
    "Digests disabled (READER_ENTITY_DIGEST=0 or Gateway rollback selected without a key).\n",
  );
  process.exit(1);
}

const bookSlug = process.env.BOOK_SLUG ?? "lord-of-the-mysteries";
const scope = await resolveReaderScope(db, bookSlug, Number.MAX_SAFE_INTEGER);
if (!scope) throw new Error(`READER_SCOPE_UNAVAILABLE:${bookSlug}`);

const topics = await getAllReaderTopics(db, scope);
process.stdout.write(
  `Backfilling digests for ${topics.length} articles at boundary ${scope.chapter}.\n`,
);

let generated = 0;
let cached = 0;
let skipped = 0;
// Bounded worker pool, shared with the lazy generation scheduler.
const queue = [...topics];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (;;) {
      const topic = queue.shift();
      if (!topic) return;
      const startedAt = Date.now();
      try {
        const page = await getEntityPage(db, scope, topic.slug);
        if (!page) {
          skipped += 1;
          continue;
        }
        const milestone = articleMilestones(page)
          .filter((value) => value <= scope.chapter)
          .at(-1);
        if (milestone === undefined) {
          skipped += 1;
          continue;
        }
        const result = await ensureEntityDigest(scope, page, milestone);
        if (result.generated) generated += 1;
        else cached += 1;
        process.stdout.write(
          `${JSON.stringify({
            slug: topic.slug,
            milestone,
            state: result.generated ? "generated" : "cached",
            ms: Date.now() - startedAt,
          })}\n`,
        );
      } catch (error) {
        skipped += 1;
        process.stdout.write(
          `${JSON.stringify({
            slug: topic.slug,
            state: "failed",
            error: error instanceof Error ? error.message : "UNKNOWN",
          })}\n`,
        );
      }
    }
  }),
);
process.stdout.write(
  `Done: ${generated} generated, ${cached} already fresh, ${skipped} skipped.\n`,
);
process.exit(0);
