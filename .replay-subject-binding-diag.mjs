// One-off diagnostic for the control-arm count drift: dump the cached
// production observations for ch2 chunk1/chunk2 next to one live run of the
// symmetric-clause arm, with registry names. Untracked dotfile, read-only DB.
import { readFileSync } from "node:fs";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";

const CASES = JSON.parse(
  readFileSync(
    "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/.data/replay-fixtures/.replay-subject-binding-cases.json",
    "utf8",
  ),
);
const CACHE_DIR = CASES.cacheDirectory;

for (const chunkIndex of [1, 2]) {
  const packet = CASES.packets.find(
    (candidate) => candidate.chapter === 2 && candidate.chunkIndex === chunkIndex,
  );
  const output = JSON.parse(
    readFileSync(`${CACHE_DIR}/${packet.cacheKey}.json`, "utf8"),
  );
  console.log(`\n===== cached production ch2 chunk ${chunkIndex} =====`);
  for (const observation of output.observations ?? []) {
    console.log(
      `  ${observation.entityRef} <- "${observation.readerText}"`,
    );
  }
}
process.exit(0);
