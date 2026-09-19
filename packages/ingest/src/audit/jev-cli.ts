import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { getConfig } from "../config";
import { loadJevCorpus, loadJevChapterTrace } from "./jev-corpus";
import { buildJevComparison, buildJevPackets, hashAuditValue, hashAuditValues, pageJevPacket, selectJevEntities, type JevPacket } from "./jev-packets";
import { buildJevControls, jevControls } from "./jev-controls";
import { buildJevTracePackets, loadJevProjectionPackets } from "./jev-inspection";
import { evaluateJevPacket, JEV_AUDIT_VERSION, JEV_MAX_REQUEST_BYTES, JEV_MODEL, jevQuestions, jevRequestBytes, summarizeJevRun, type JevSummary } from "./jev";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter((x) => x !== "--"), options: {
    entity: { type: "string", multiple: true }, query: { type: "string", multiple: true }, kind: { type: "string", multiple: true },
    "source-chapter": { type: "string", multiple: true }, "source-range": { type: "string" }, "all-entities": { type: "boolean" }, "trace-chapter": { type: "string", multiple: true },
    "projection-chapter": { type: "string", multiple: true }, "inspect-only": { type: "boolean" }, "failed-only": { type: "boolean" },
    to: { type: "string" }, from: { type: "string" }, sample: { type: "string" }, repeats: { type: "string" }, concurrency: { type: "string" },
    "max-packets": { type: "string" }, packet: { type: "string" }, out: { type: "string" }, replay: { type: "string" },
    cases: { type: "string" },
    "oversized-only": { type: "boolean" }, "page-oversized": { type: "boolean" },
    controls: { type: "boolean" }, reported: { type: "boolean" }, "dry-run": { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("Read-only Jev audit: --reported | --entity SLUG (repeatable) | --query TEXT | --kind KIND | --sample N | --all-entities | --controls\n--to N --from N --source-chapter N --source-range START:END --trace-chapter N --projection-chapter N --inspect-only\n--cases FILE evaluates private bounded-decision fixtures; expected answers stay out of model state.\n--repeats N (3–10) --concurrency N (1–32, default 4)\n--dry-run exports only; --replay RUN_DIR reuses exact packets; --failed-only retries failed/unfinished packets.\n--page-oversized repacks context into explicitly partial pages; --oversized-only selects large parents.\n--packet SUBSTRING --max-packets N select explicitly. --out NAME creates a new private .data/jev-audit/NAME directory.\nResults are diagnostic leads, never repairs."); return;
  }
  const integer = (value: string | undefined, fallback: number, min = 1, max = 10000) => {
    const n = value === undefined ? fallback : Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`JEV_INVALID_INTEGER: ${value}`);
    return n;
  };
  const repeats = integer(values.repeats, 3, 3, 10);
  const concurrency = integer(values.concurrency, 4, 1, 32);
  const from = integer(values.from, 1);
  if ([values.replay, values.cases, values.controls].filter(Boolean).length > 1) throw new Error("JEV_SELECT_ONE_INPUT_MODE");
  if (values["failed-only"] && !values.replay) throw new Error("JEV_FAILED_ONLY_REQUIRES_REPLAY");
  const config = getConfig();
  if (!values["dry-run"] && !config.AI_GATEWAY_API_KEY) throw new Error("JEV_GATEWAY_KEY_REQUIRED");
  const auditRoot = resolve(root, ".data/jev-audit");
  const out = resolve(auditRoot, values.out ?? new Date().toISOString().replace(/[:.]/g, "-"));
  const rel = relative(auditRoot, out);
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) throw new Error("JEV_OUTPUT_MUST_BE_PRIVATE_SUBDIRECTORY");
  await mkdir(auditRoot, { recursive: true, mode: 0o700 });
  await mkdir(out, { mode: 0o700 }); // Never overwrite a previous run.
  const save = (name: string, value: unknown) => writeFile(join(out, name), JSON.stringify(value, null, 2), { mode: 0o600, flag: "wx" });
  const saveArray = async (name: string, values: Iterable<unknown>) => {
    const file = await open(join(out, name), "wx", 0o600);
    try {
      await file.write("[\n");
      let first = true;
      for (const value of values) {
        if (!first) await file.write(",\n");
        await file.write(JSON.stringify(value));
        first = false;
      }
      await file.write("\n]\n");
    } finally { await file.close(); }
  };
  let packets: JevPacket[];
  let provenance: unknown;
  let expectedAnswers: Record<string, Record<string, string>> = {};
  if (values.replay) {
    const replay = resolve(root, values.replay);
    const manifest = JSON.parse(await readFile(join(replay, "manifest.json"), "utf8"));
    if (manifest.packetFormat === "json-array-lines-v1") {
      packets = [];
      const stream = createReadStream(join(replay, "packets.json"));
      try {
        for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
          if (line === "[" || line === "]" || !line.trim()) continue;
          packets.push(JSON.parse(line.endsWith(",") ? line.slice(0, -1) : line));
        }
      } finally { stream.destroy(); }
    } else packets = JSON.parse(await readFile(join(replay, "packets.json"), "utf8")) as JevPacket[];
    if (manifest.model !== JEV_MODEL || manifest.questionsHash !== hashAuditValues((function* () { for (const p of packets) yield jevQuestions(p); })())) throw new Error("JEV_REPLAY_CONTRACT_CHANGED: use the original question contract");
    expectedAnswers = manifest.provenance?.expectedAnswers ?? {};
    provenance = { replay, packetFileHash: hashAuditValue(packets), expectedAnswers };
    if (values["failed-only"]) {
      // Finished packet receipts survive interrupted runs without summary.json.
      const completed = new Map<string, string>();
      for (const name of (await readdir(replay)).filter((n) => /^result-\d+\.json$/.test(n))) {
        const receipt = JSON.parse(await readFile(join(replay, name), "utf8"));
        completed.set(receipt.packetId, receipt.packetHash);
      }
      packets = packets.filter((p) => completed.get(p.id) !== hashAuditValue(p));
    }
  } else if (values.cases) {
    const file = resolve(root, values.cases);
    const schema = z.object({ cases: z.array(z.object({
      packet: z.object({ id: z.string().min(1), mode: z.literal("decision_experiment"), chapter: z.number().int().positive(), entityIds: z.array(z.string()), focus: z.string(),
        records: z.array(z.object({ id: z.string(), type: z.string(), chapter: z.number().int().positive(), entityIds: z.array(z.string()), text: z.string(), evidenceId: z.string().optional(), runId: z.string().nullable(), data: z.record(z.string(), z.unknown()) })),
        context: z.record(z.string(), z.unknown()), limitations: z.array(z.string()),
        evaluationQuestions: z.record(z.string(), z.object({ type: z.literal("choice"), instructions: z.string(), criteria: z.record(z.string(), z.string()) })),
      }), expected: z.record(z.string(), z.string()),
    })).min(1) });
    const input = schema.parse(JSON.parse(await readFile(file, "utf8")));
    packets = input.cases.map((c) => c.packet);
    if (new Set(packets.map((p) => p.id)).size !== packets.length) throw new Error("JEV_DUPLICATE_CASE_IDS");
    expectedAnswers = Object.fromEntries(input.cases.map((c) => [c.packet.id, c.expected]));
    for (const { packet, expected } of input.cases) {
      if (!Object.keys(packet.evaluationQuestions).length || Object.values(packet.evaluationQuestions).some((q) => !Object.keys(q.criteria).length)) throw new Error("JEV_EMPTY_QUESTIONS");
      for (const [question, choice] of Object.entries(expected)) {
        if (!Object.hasOwn(packet.evaluationQuestions[question]?.criteria ?? {}, choice)) throw new Error(`JEV_INVALID_EXPECTATION: ${packet.id} ${question}`);
      }
      if (packet.records.some((r) => r.chapter > packet.chapter)) throw new Error(`JEV_FUTURE_CASE_RECORD: ${packet.id}`);
    }
    provenance = { caseFile: file, caseFileHash: hashAuditValue(input), expectedAnswers };
    // Expected labels are saved in provenance, never included in model state.
  } else if (values.controls) {
    packets = buildJevControls(); provenance = { synthetic: true };
  } else {
    const corpus = await loadJevCorpus(config, values.to ? integer(values.to, 1) : undefined);
    const reported = values.reported || !(values.entity?.length || values.query?.length || values.kind?.length || values.sample || values["all-entities"] || values["source-range"] || values["source-chapter"]?.length);
    const ids = values["all-entities"] ? corpus.entities.map((e) => e.id) : selectJevEntities(corpus, { entities: values.entity ?? [], queries: values.query ?? [], kinds: values.kind ?? [], sample: integer(values.sample, 0, 0), reported });
    const sourceChapters = (values["source-chapter"] ?? []).map((v) => integer(v, 1));
    if (values["source-range"]) {
      const parts = values["source-range"].split(":");
      if (parts.length !== 2 || parts.some((p) => !p)) throw new Error("JEV_INVALID_SOURCE_RANGE");
      const start = integer(parts[0], 1), end = integer(parts[1], corpus.book.chapter, start, corpus.book.chapter);
      sourceChapters.push(...Array.from({ length: end - start + 1 }, (_, i) => start + i));
    }
    packets = values["inspect-only"] ? [] : buildJevPackets(corpus, ids, sourceChapters);
    if (reported && !values["inspect-only"]) {
      const languages = [...new Set(corpus.names.filter((n) => ["elvish", "elfish", "ancient elvish"].includes(n.displayName.toLowerCase())).map((n) => n.entityId))];
      if (languages.length > 1) packets.push(buildJevComparison(corpus, languages, corpus.book.chapter));
    }
    for (const ch of values["trace-chapter"] ?? []) {
      const chapter = integer(ch, 1);
      if (chapter > corpus.book.chapter) throw new Error("JEV_TRACE_OUTSIDE_BOUNDARY");
      const trace = await loadJevChapterTrace(config, corpus.book.id, chapter);
      await save(`trace-ch${chapter}.json`, trace);
      packets.push(...buildJevTracePackets(corpus, trace, ids));
    }
    for (const ch of values["projection-chapter"] ?? []) {
      const chapter = integer(ch, 1);
      if (chapter > corpus.book.chapter) throw new Error("JEV_PROJECTION_OUTSIDE_BOUNDARY");
      packets.push(...await loadJevProjectionPackets(config, corpus, ids, chapter));
    }
    provenance = { book: corpus.book, entities: corpus.entities.length, records: corpus.records.length, selectedEntityIds: ids,
      selectedNames: corpus.names.filter((n) => ids.includes(n.entityId)).map((n) => ({ entityId: n.entityId, chapter: n.visibleFromChapter, name: n.displayName, slug: n.slug })),
      runs: corpus.runs, corpusHash: hashAuditValue(corpus) };
  }
  const candidateCount = packets.length;
  packets = packets.filter((p) => p.chapter >= from && (!values.packet || p.id.includes(values.packet)))
    .sort((a, b) => a.chapter - b.chapter || a.id.localeCompare(b.id))
    .slice(0, values["max-packets"] ? integer(values["max-packets"], 1) : undefined);
  if (values["oversized-only"]) packets = packets.filter((p) => jevRequestBytes(p) > JEV_MAX_REQUEST_BYTES);
  if (values["page-oversized"]) packets = packets.flatMap((p) => pageJevPacket(p, JEV_MAX_REQUEST_BYTES, jevRequestBytes));
  const oversized = packets.filter((p) => jevRequestBytes(p) > JEV_MAX_REQUEST_BYTES).map((p) => p.id);
  console.log(JSON.stringify({ state: "exporting", out, candidateCount, selectedPackets: packets.length, oversized: oversized.length }));
  await saveArray("packets.json", packets);
  await saveArray("requests.json", (function* () {
    for (const packet of packets) yield { packetId: packet.id, model: JEV_MODEL, state: JSON.stringify(packet), questions: jevQuestions(packet), providerOptions: { gateway: { disallowPromptTraining: true } } };
  })());
  await save("manifest.json", { version: JEV_AUDIT_VERSION, model: JEV_MODEL, packetFormat: "json-array-lines-v1", createdAt: new Date().toISOString(), gitCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    repeats, concurrency, maxRequestBytes: JEV_MAX_REQUEST_BYTES, providerOptions: { gateway: { disallowPromptTraining: true } }, provenance, candidateCount, selectedPackets: packets.length,
    oversized, questionsHash: hashAuditValues((function* () { for (const p of packets) yield jevQuestions(p); })()), authority: "read_only_diagnostic_leads", historicalMeaning: "earliest observed in inspected records of the surviving corpus; not proven first cause or replay of the original model request" });
  console.log(JSON.stringify({ state: "evaluating", out, candidateCount, selectedPackets: packets.length, oversized: oversized.length }));
  if (values["dry-run"]) return;
  // Oversized packets fail individually without withholding independent work.
  const results: JevSummary[] = [];
  const failures: { packetId: string; error: string }[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < packets.length) {
      const index = next++;
      const packet = packets[index]!;
      try {
        const result = await evaluateJevPacket(packet, config.AI_GATEWAY_API_KEY!, repeats,
          (attempt) => save(`call-${index}-${attempt.repeat}-${attempt.attempt}.json`, { packetId: packet.id, packetHash: hashAuditValue(packet), ...attempt }));
        await save(`result-${index}.json`, result); results.push(result);
      } catch (error) { failures.push({ packetId: packet.id, error: error instanceof Error ? error.message : "unknown" }); }
      if ((results.length + failures.length) % 20 === 0 || results.length + failures.length === packets.length) console.log(JSON.stringify({ completed: results.length, failed: failures.length, total: packets.length }));
    }
  }));
  const controls = results.filter((r) => r.mode === "control").map((r) => {
    const control = jevControls.find((c) => r.packetId === `control-${c.key}`)!;
    return { packetId: r.packetId, category: control.category, expected: control.expected, actual: r.verdicts[control.category]?.choice, pass: r.verdicts[control.category]?.choice === control.expected };
  });
  const experiments = results.filter((r) => expectedAnswers[r.packetId]).map((r) => ({ packetId: r.packetId,
    decisions: Object.entries(expectedAnswers[r.packetId]!).map(([question, expected]) => ({ question, expected, actual: r.verdicts[question]?.choice, pass: r.verdicts[question]?.choice === expected, probabilities: r.verdicts[question]?.probabilities, confidence: r.verdicts[question]?.confidence })) }));
  const summary = { completed: results.length, failed: failures.length, selected: packets.length, failures, controls, experiments, categories: summarizeJevRun(results) };
  await save("summary.json", summary);
  console.log(JSON.stringify({ out, completed: results.length, failed: failures.length, controls, experiments, categories: summary.categories.map(({ category, supportedPackets, unstablePackets }) => ({ category, supportedPackets, unstablePackets })) }));
  if (failures.length || controls.some((c) => !c.pass) || experiments.some((e) => e.decisions.some((d) => !d.pass))) process.exitCode = 1;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "JEV_AUDIT_FAILED"); process.exitCode = 1; });
