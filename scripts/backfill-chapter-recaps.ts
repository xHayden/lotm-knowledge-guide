// Pre-warm the chapter-recap cache for every reader-visible chapter.
//
// Recaps are otherwise generated lazily on first demand; this walks chapters
// 1..reader boundary so no reader (or ask-agent tool call) pays first-request
// latency. The ceiling comes from resolveReaderScope with an oversized request
// — it clamps to books.reader_through_chapter, so this script CANNOT generate
// a recap for an unpublished chapter no matter what is passed. Skips chapters
// that already have one (getChapterRecap reads before it generates).
//
//   pnpm recaps:backfill

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import process from "node:process";

// The generation lib is env-agnostic (config injected); this script assembles
// the same reader writer config the app uses, from .env.local + shared defaults.
// Paths resolve from the repo root, not the invoking cwd — pnpm runs this
// from packages/db.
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

const { createDatabase, resolveReaderScope } = await import(
  "../packages/db/src/index.ts"
);
const { getChapterRecap } = await import("../src/lib/recaps.ts");
const { readerWriterConfig } = await import("../src/lib/gateway.ts");
const runtimeDefaults = (
  await import("../config/runtime-defaults.json", { with: { type: "json" } })
).default;

const modelConfig = readerWriterConfig();
if (!modelConfig) {
  process.stderr.write("Gateway writer selected but AI_GATEWAY_API_KEY is not set.\n");
  process.exit(1);
}

const bookSlug = process.env.BOOK_SLUG ?? runtimeDefaults.bookSlug;
const { db, connection } = createDatabase(
  process.env.DATABASE_URL ?? runtimeDefaults.databaseUrl,
);

try {
  const scope = await resolveReaderScope(
    db,
    bookSlug,
    Number.MAX_SAFE_INTEGER,
  );
  if (!scope) throw new Error(`READER_SCOPE_UNAVAILABLE:${bookSlug}`);
  process.stdout.write(`Backfilling recaps for chapters 1-${scope.chapter}.\n`);
  for (let chapter = 1; chapter <= scope.chapter; chapter += 1) {
    const startedAt = Date.now();
    const recap = await getChapterRecap(db, scope, chapter, modelConfig);
    process.stdout.write(
      `${JSON.stringify({
        chapter,
        state: recap ? "ok" : "unavailable",
        bodyChars: recap?.body.length ?? 0,
        mentions: recap?.mentions.length ?? 0,
        ms: Date.now() - startedAt,
      })}\n`,
    );
  }
} finally {
  await connection.end();
}
