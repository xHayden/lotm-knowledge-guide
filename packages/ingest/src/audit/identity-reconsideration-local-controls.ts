/**
 * Source-explicit, audit-only controller controls for the focused owner.
 * Default mode freezes exact production packets with fetch intercepted. The
 * local 31B battery requires --execute and a reviewed fixture hash; never run
 * it as part of ingestion or a test suite.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { getConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "../pipeline/historian";
import { priorFactQueryTokens } from "../pipeline/historian";
import type { AcceptedIdentityComparison } from "../pipeline/identity-context";
import type { ChapterAssignmentReviewItem } from "../pipeline/identity-review";
import type { ObjectGroup, PriorTarget } from "../pipeline/identity-review-comparisons";
import {
  applyReconsideration, buildReconsiderationScope,
  reconsiderationResponseSchema, reconsiderIdentityComponents,
  type ReconsiderationInput, type ReconsiderationResponse,
} from "../pipeline/identity-review-reconsideration";
import { privateIdentityArchivePath } from "./identity-reconsideration-archive";

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const fixtureDir = ".data/identity-reconsideration-20260930/local-controls-flat-v1";
const defaultPreparedDir = "prepared-v2";
const baseUrl = "http://127.0.0.1:11434";
const model = "gemma4:31b-mlx";
const digest = "637cc0ff15709212de4aa694be67e3af5e80533ca538c86ad69c53c511e40840";
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const stageSourcePath = fileURLToPath(new URL("../pipeline/identity-review-reconsideration.ts", import.meta.url));
const harnessSourcePath = fileURLToPath(import.meta.url);

type Prior = { key: string; entityRef: string; name: string; matchedDesignation?: string;
  excerpt: string; factRef: string; factText: string };
type Ref = { handle: string; name: string; nameKind: "name" | "provisional";
  blockId: string; evidenceQuote: string; priorKeys: string[] };
type Binding = { candidateHandle: string; referentHandles: string[];
  priorKey: string | null; anchorReferentHandle: string | null };
type History = { referentHandle: string; currentMeaning: string; candidateBindings: Binding[];
  comparisons: AcceptedIdentityComparison["comparisons"] };
type Case = { id: string; chapter: number; blocks: Array<{ id: string; text: string }>;
  priorCorpus: Prior[]; referents: Ref[];
  oldComponent: { members: string[]; priorKey: string; anchorReferentHandle: string };
  selectedPriorKeys: string[]; comparisonHistory: History[] };
type CasesFile = { version: 1; cases: Case[] };
type ExpectedFile = { version: 1; responses: Record<string, ReconsiderationResponse> };

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

function buildInput(spec: Case) {
  assert(spec.referents.length === 2 && spec.referents.every((ref, i) => ref.handle === `r${i}`),
    "LOCAL_CONTROL_REFERENT_ORDER_INVALID");
  const priorByKey = new Map(spec.priorCorpus.map((prior) => [prior.key, prior]));
  assert(priorByKey.size === spec.priorCorpus.length, "LOCAL_CONTROL_PRIOR_DUPLICATE");
  let offset = 0;
  const blocks: SourceBlock[] = spec.blocks.map((block, index) => {
    const startCodePoint = offset;
    offset += Array.from(block.text).length + 1;
    return { id: block.id, order: index, kind: "paragraph", text: block.text,
      startCodePoint, endCodePoint: offset - 1 };
  });
  const items: ChapterAssignmentReviewItem[] = spec.referents.map((ref) => {
    const source = blocks.find((block) => block.id === ref.blockId);
    assert(source?.text.includes(ref.evidenceQuote), "LOCAL_CONTROL_REFERENT_SOURCE_INVALID");
    const targets = new Map<string, PriorTarget>();
    for (const key of ref.priorKeys) {
      const prior = priorByKey.get(key);
      assert(prior, "LOCAL_CONTROL_PRIOR_CARD_MISSING");
      const matchedDesignation = prior.matchedDesignation ?? prior.name;
      const words = (text: string) => text.normalize("NFKC").toLocaleLowerCase()
        .match(/[\p{L}\p{N}]+/gu)?.filter((word) => word !== "the") ?? [];
      const priorWords = new Set(words(`${prior.name} ${matchedDesignation}`));
      targets.set(key, {
        kind: "prior_candidate", handle: key,
        candidateSetId: `set:${spec.id}:${ref.handle}`, candidateHandle: `candidate:${key}`,
        name: prior.name, nameKind: "name", matchedDesignation,
        objectKind: "organization", firstKnownChapter: 5,
        exactMatch: matchedDesignation === ref.name,
        lexicalMatch: words(ref.name).some((word) => priorWords.has(word)),
        semanticDistance: null, excerpt: prior.excerpt,
      });
    }
    const entity = { candidateId: `entity:${spec.id}:${ref.handle}`, ref: `new:${ref.handle}`,
      preferredName: ref.name, kind: "organization",
      nameKind: ref.nameKind,
      blockId: ref.blockId, evidenceQuote: ref.evidenceQuote };
    return {
      handle: ref.handle,
      assignment: {
        entity, context: source!.text, priorCandidateSetId: `set:${spec.id}:${ref.handle}`,
        priorCandidates: [...targets.values()].map((target) => ({
          candidateHandle: target.candidateHandle, name: target.name,
          nameKind: target.nameKind, matchedDesignation: target.matchedDesignation,
          kind: target.objectKind, firstKnownChapter: target.firstKnownChapter,
          exactMatch: target.exactMatch, lexicalMatch: target.lexicalMatch,
          semanticDistance: target.semanticDistance, excerpt: target.excerpt,
        })), initialDecision: { referentId: entity.candidateId,
          decision: "unresolved", candidateHandle: null, designationKind: null },
        initialTarget: null, initialPriorReference: null,
      } as ChapterAssignmentReviewItem["assignment"],
      targets: targets as ChapterAssignmentReviewItem["targets"],
      manifest: {
        referentHandle: ref.handle,
        proposedDesignation: { text: ref.name, designationKind: entity.nameKind,
          kind: entity.kind, blockId: ref.blockId },
        priorCorpusTargets: [...targets.values()].map((target) => ({
          targetHandle: target.handle, name: target.name, nameKind: target.nameKind,
          matchedDesignation: target.matchedDesignation, kind: target.objectKind,
          firstKnownChapter: target.firstKnownChapter, exactMatch: target.exactMatch,
          lexicalMatch: target.lexicalMatch, semanticDistance: target.semanticDistance,
          excerpt: target.excerpt,
        })),
      },
    };
  });
  const itemByHandle = new Map(items.map((item) => [item.handle, item]));
  const anchor = itemByHandle.get(spec.oldComponent.anchorReferentHandle);
  const root = anchor?.targets.get(spec.oldComponent.priorKey);
  assert(anchor && root?.kind === "prior_candidate", "LOCAL_CONTROL_OLD_ANCHOR_INVALID");
  const oldGroup: ObjectGroup = { members: spec.oldComponent.members.map((handle) => {
    const item = itemByHandle.get(handle);
    assert(item, "LOCAL_CONTROL_OLD_MEMBER_INVALID");
    return { item, kind: item.assignment.entity.nameKind ?? "provisional",
      designationText: item.assignment.entity.preferredName };
  }), prior: { key: spec.oldComponent.priorKey, anchor, target: root }, createNew: false };
  const comparisons: AcceptedIdentityComparison[] = spec.comparisonHistory.map((history) => {
    const owner = itemByHandle.get(history.referentHandle);
    assert(owner, "LOCAL_CONTROL_HISTORY_SUBJECT_INVALID");
    const candidateBindings = history.candidateBindings.map((binding) => {
      if (!binding.priorKey) return { candidateHandle: binding.candidateHandle,
        referentHandles: binding.referentHandles, priorTarget: null };
      const source = itemByHandle.get(binding.anchorReferentHandle ?? "")?.targets.get(binding.priorKey);
      assert(source?.kind === "prior_candidate", "LOCAL_CONTROL_HISTORY_RECEIPT_INVALID");
      return { candidateHandle: binding.candidateHandle,
        referentHandles: binding.referentHandles,
        priorTarget: { candidateSetId: source.candidateSetId,
          candidateHandle: source.candidateHandle } };
    });
    assert(history.comparisons.length === candidateBindings.length &&
      history.comparisons.every((row) => candidateBindings.some((binding) =>
        binding.candidateHandle === row.candidateHandle)), "LOCAL_CONTROL_ROW_BINDINGS_INVALID");
    return { referentHandle: history.referentHandle,
      currentMeaning: history.currentMeaning,
      shownCompleteCurrentSourceBlockIds: blocks.map((block) => block.id),
      inspectedCompleteCurrentSourceBlockIds: [], candidateBindings,
      comparisons: history.comparisons };
  });
  const trigger = spec.comparisonHistory.find((history) => history.referentHandle === "r1");
  assert(trigger && trigger.comparisons.some((row) => row.relationship === "same_object" &&
    trigger.candidateBindings.some((binding) => binding.candidateHandle === row.candidateHandle &&
      binding.referentHandles.includes("r0") && binding.priorKey === spec.oldComponent.priorKey)),
  "LOCAL_CONTROL_SELECTED_OLD_GROUP_NOT_JUDGED_SAME");
  for (const priorKey of spec.selectedPriorKeys)
    assert(trigger.comparisons.some((row) => row.relationship === "same_object" &&
      trigger.candidateBindings.some((binding) => binding.candidateHandle === row.candidateHandle &&
        binding.priorKey === priorKey && binding.anchorReferentHandle === "r1")),
    `LOCAL_CONTROL_SELECTED_PRIOR_NOT_JUDGED_SAME:${priorKey}`);
  const receipts = new Map(items.flatMap((item) => [...item.targets.values()]
    .filter((target): target is Extract<typeof target, { kind: "prior_candidate" }> =>
      target.kind === "prior_candidate")
    .map((target) => [`${target.candidateSetId}:${target.candidateHandle}`,
      priorByKey.get(target.handle)!] as const)));
  const invocations: unknown[] = [];
  const historian = {
    resolutionCandidateEntityId: (setId: string, handle: string) =>
      receipts.get(`${setId}:${handle}`)?.entityRef ?? null,
    reviewedIdentityContextForCandidate: () => null, // Synthetic prior has no reviewed occurrence ledger.
    call: async (name: string, args: { entityRef: string; query?: string }) => {
      assert(name === "get_prior_entity_facts" || name === "get_prior_neighbors",
        "LOCAL_CONTROL_HISTORIAN_TOOL_FORBIDDEN");
      const prior = spec.priorCorpus.find((entry) => entry.entityRef === args.entityRef);
      assert(prior, "LOCAL_CONTROL_UNEXPOSED_PRIOR_ENTITY");
      const queryTokens = priorFactQueryTokens(args.query);
      const facts = queryTokens.length === 0 || queryTokens.some((token) =>
        prior.factText.normalize("NFKC").toLocaleLowerCase().includes(token))
        ? [{ factRef: prior.factRef, chapter: 5, text: prior.factText,
          status: "confirmed", factKind: "observation" }] : [];
      const result = name === "get_prior_entity_facts"
        ? { status: "ok", entityRef: prior.entityRef, facts }
        : { status: "ok", entityRef: prior.entityRef, neighbors: [] };
      invocations.push({ name, args, result });
      auditRecord("local_control_synthetic_historian_lookup", { name, args, result });
      return result;
    },
  } as unknown as Historian;
  const config = { ...getConfig(), LLM_CHAT_PROVIDER: "ollama" as const,
    OLLAMA_BASE_URL: baseUrl, OLLAMA_EXTRACTION_MODEL: model,
    IDENTITY_REVIEW_PERSISTENT_CONTEXT: "1" as const,
    CONTENT_FINAL_PHASE_RESERVE: "1" as const };
  const input: ReconsiderationInput = {
    config, chapter: spec.chapter, current: items[1]!, blocks,
    currentMember: { item: items[1]!, kind: items[1]!.assignment.entity.nameKind ?? "provisional",
      designationText: items[1]!.assignment.entity.preferredName },
    groups: [oldGroup], selectedGroups: new Set([oldGroup]),
    selectedPriorKeys: new Set(spec.selectedPriorKeys), comparisons,
    historian, priorObjectHandle: (target) => target.handle,
  };
  return { input, scope: buildReconsiderationScope(input), invocations };
}

const canonicalGroups = (groups: readonly ObjectGroup[]) => groups.map((group) => ({
  priorKey: group.prior?.key ?? null, createNew: group.createNew,
  members: group.members.map((member) => member.item.handle).sort(),
})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** Score semantic relationship pairs by resolved entity, never cN/row handle. */
function canonicalRowPairs(input: ReconsiderationInput, groups: readonly ObjectGroup[],
  comparisons: readonly AcceptedIdentityComparison[]) {
  const groupKey = (group: ObjectGroup) => group.prior ? `prior:${group.prior.key}` :
    `${group.createNew ? "new" : "unresolved"}:${group.members.map((member) =>
      member.item.handle).sort().join(",")}`;
  const byHandle = new Map(groups.flatMap((group) => group.members.map((member) =>
    [member.item.handle, groupKey(group)] as const)));
  const receipts = new Map(input.groups.flatMap((group) => group.members.map((member) => member.item))
    .concat(input.current).flatMap((item) => [...item.targets.values()]
      .filter((target): target is Extract<typeof target, { kind: "prior_candidate" }> =>
        target.kind === "prior_candidate")
      .map((target) => [`${target.candidateSetId}:${target.candidateHandle}`,
        `prior:${target.handle}`] as const)));
  const pairs = comparisons.flatMap((record) => {
    const subject = byHandle.get(record.referentHandle);
    assert(subject, "LOCAL_CONTROL_ROW_SUBJECT_GROUP_MISSING");
    const bindings = new Map(record.candidateBindings.map((binding) =>
      [binding.candidateHandle, binding]));
    return record.comparisons.map((row) => {
      const binding = bindings.get(row.candidateHandle);
      assert(binding, "LOCAL_CONTROL_ROW_BINDING_MISSING");
      const endpoints = binding.referentHandles.map((handle) => {
        const key = byHandle.get(handle);
        assert(key, "LOCAL_CONTROL_ROW_ENDPOINT_GROUP_MISSING");
        return key;
      });
      if (binding.priorTarget) {
        const prior = receipts.get(`${binding.priorTarget.candidateSetId}:${binding.priorTarget.candidateHandle}`);
        assert(prior, "LOCAL_CONTROL_ROW_PRIOR_RECEIPT_MISSING");
        endpoints.push(prior);
      }
      assert(endpoints.length > 0, "LOCAL_CONTROL_ROW_ENDPOINT_EMPTY");
      return JSON.stringify([subject, [...new Set(endpoints)].sort().join("|"), row.relationship]);
    });
  });
  return [...new Set(pairs)].sort();
}

async function captureFirstWire(input: ReconsiderationInput) {
  let body: string | null = null;
  const originalFetch = globalThis.fetch;
  const originalWrite = process.stdout.write.bind(process.stdout);
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    assert(new URL(url instanceof Request ? url.url : url).href === `${baseUrl}/api/chat`,
      "LOCAL_CONTROL_NONLOCAL_FETCH_FORBIDDEN");
    assert(body === null && typeof init?.body === "string", "LOCAL_CONTROL_WIRE_CAPTURE_INVALID");
    body = init.body;
    throw new Error("LOCAL_CONTROL_FETCH_INTERCEPTED");
  }) as typeof fetch;
  process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    await auditScope({ enabled: false }, () => reconsiderIdentityComponents(input));
    throw new Error("LOCAL_CONTROL_FETCH_NOT_CALLED");
  } catch (error) {
    if (!body) throw error;
  } finally {
    globalThis.fetch = originalFetch;
    process.stdout.write = originalWrite;
  }
  return body!;
}

async function localModelStatus() {
  const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(10_000) });
  assert(response.ok, "LOCAL_CONTROL_OLLAMA_PREFLIGHT_FAILED");
  const installed = (await response.json() as any).models?.find((entry: any) => entry.name === model);
  assert(installed?.digest === digest, "LOCAL_CONTROL_MODEL_DIGEST_MISMATCH");
  return { name: installed.name, digest: installed.digest, size: installed.size };
}

async function main() {
  const { values } = parseArgs({ options: { execute: { type: "boolean" },
    "reviewed-cases-hash": { type: "string" },
    "prepared-dir": { type: "string" } } });
  const preparedDir = values["prepared-dir"] ?? defaultPreparedDir;
  assert(/^[a-z][a-z0-9-]*$/.test(preparedDir), "LOCAL_CONTROL_PREPARED_DIR_INVALID");
  const folder = await privateIdentityArchivePath(fixtureDir);
  const preparedPath = await privateIdentityArchivePath(`${fixtureDir}/${preparedDir}`);
  const casesText = await readFile(resolve(folder, "cases.json"), "utf8");
  const expectedText = await readFile(resolve(folder, "expected-valid-responses.json"), "utf8");
  const cases = JSON.parse(casesText) as CasesFile;
  const expected = JSON.parse(expectedText) as ExpectedFile;
  assert(cases.version === 1 && expected.version === 1 && cases.cases.length === 3,
    "LOCAL_CONTROL_FIXTURE_VERSION_INVALID");
  const casesHash = sha(casesText), expectedHash = sha(expectedText);
  const prepared: Array<{ id: string; firstWireHash: string; firstWireBytes: number;
    affected: string[]; rows: number; shownBlocks: number; priorOptions: number;
    expectedGroups: ReturnType<typeof canonicalGroups>;
    expectedRowPairs: ReturnType<typeof canonicalRowPairs> }> = [];
  const built = cases.cases.map((spec) => {
    const { input, scope, invocations } = buildInput(spec);
    const valid = reconsiderationResponseSchema.parse(expected.responses[spec.id]);
    const applied = applyReconsideration(input, scope, valid, []);
    assert(invocations.length === 0, "LOCAL_CONTROL_EXPECTED_HISTORIAN_CALLED");
    return { spec, input, scope, expectedGroups: canonicalGroups(applied.groups),
      expectedRowPairs: canonicalRowPairs(input, applied.groups, applied.comparisons), invocations };
  });
  if (!values.execute) {
    assert(!values["reviewed-cases-hash"], "LOCAL_CONTROL_PREPARE_REVIEW_HASH_UNEXPECTED");
    const out = preparedPath;
    await mkdir(out, { recursive: true, mode: 0o700 });
    const [stageSource, harnessSource] = await Promise.all([
      readFile(stageSourcePath), readFile(harnessSourcePath),
    ]);
    await writeFile(resolve(out, "stage-source.ts"), stageSource,
      { flag: "wx", mode: 0o600 });
    await writeFile(resolve(out, "harness-source.ts"), harnessSource,
      { flag: "wx", mode: 0o600 });
    for (const control of built) {
      const body = await captureFirstWire(control.input);
      const request = JSON.parse(body);
      const packet = JSON.parse(request.messages.find((message: any) => message.role === "user")?.content ?? "null");
      assert(!("expected" in packet) && !("caseId" in packet) &&
        request.model === model, "LOCAL_CONTROL_BLIND_PACKET_INVALID");
      await writeFile(resolve(out, `${control.spec.id}-first-request.json`), body,
        { flag: "wx", mode: 0o600 });
      prepared.push({ id: control.spec.id, firstWireHash: sha(body),
        firstWireBytes: Buffer.byteLength(body),
        affected: control.scope.affected.map((item) => item.handle),
        rows: control.scope.rows.length,
        shownBlocks: control.scope.shownBlocks.length,
        priorOptions: control.scope.priorOptions.length,
        expectedGroups: control.expectedGroups,
        expectedRowPairs: control.expectedRowPairs });
    }
    const manifest = { casesHash, expectedHash, model, digest,
      responseContract: "single_objects_assignment_enum",
      codeSources: { stage: { file: "stage-source.ts", sha256: sha(stageSource) },
        harness: { file: "harness-source.ts", sha256: sha(harnessSource) } },
      repetitionsPlannedPerCase: 3, provider: "loopback_ollama_only",
      authority: "prepared_not_dispatched", prepared };
    await writeFile(resolve(out, "manifest.json"), JSON.stringify(manifest),
      { flag: "wx", mode: 0o600 });
    process.stdout.write(`${JSON.stringify({ out, casesHash, expectedHash,
      cases: prepared.map(({ id, firstWireHash, firstWireBytes, affected, rows,
        shownBlocks, priorOptions }) => ({ id, firstWireHash, firstWireBytes,
        affected, rows, shownBlocks, priorOptions })) })}\n`);
    return;
  }
  assert(values["reviewed-cases-hash"] === casesHash,
    "LOCAL_CONTROL_REVIEWED_CASES_HASH_REQUIRED");
  const manifest = JSON.parse(await readFile(resolve(preparedPath, "manifest.json"), "utf8"));
  assert(manifest.casesHash === casesHash && manifest.expectedHash === expectedHash &&
    manifest.prepared.length === built.length, "LOCAL_CONTROL_PREPARED_FIXTURE_CHANGED");
  assert(manifest.codeSources?.stage?.sha256 === sha(await readFile(stageSourcePath)) &&
    manifest.codeSources?.harness?.sha256 === sha(await readFile(harnessSourcePath)),
  "LOCAL_CONTROL_PREPARED_CODE_CHANGED");
  for (const control of built) {
    const frozen = manifest.prepared.find((entry: any) => entry.id === control.spec.id);
    assert(frozen?.firstWireHash === sha(await captureFirstWire(control.input)),
      "LOCAL_CONTROL_PREPARED_WIRE_CHANGED");
  }
  const installed = await localModelStatus();
  const out = await privateIdentityArchivePath(`${fixtureDir}/runs/${randomUUID()}`);
  await mkdir(out, { recursive: true, mode: 0o700 });
  const summaries: Array<Record<string, unknown>> = [];
  for (const control of built) for (let repeat = 0; repeat < 3; repeat++) {
    control.invocations.length = 0;
    const sessionId = randomUUID();
    const originalWrite = process.stdout.write.bind(process.stdout);
    const logs: string[] = [];
    let result: Awaited<ReturnType<typeof reconsiderIdentityComponents>> | null = null;
    let error: string | null = null;
    process.stdout.write = ((chunk: string | Uint8Array) => {
      logs.push(String(chunk)); return true;
    }) as typeof process.stdout.write;
    try {
      result = await auditScope({ enabled: true, directory: resolve(out, "model-audit"),
        sessionId, context: { book: "synthetic_controller_control", chapter: control.spec.chapter,
          command: "identity-reconsideration-local-controls" } }, async () => {
        auditRecord("local_control_run_metadata", { casesHash, expectedHash,
          controlId: control.spec.id, repeat, model, installed,
          sourceBlockHashes: control.input.blocks.map((block) => ({ id: block.id, hash: sha(block.text) })) });
        return reconsiderIdentityComponents(control.input);
      });
    } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
    finally { process.stdout.write = originalWrite; }
    const actualGroups = result ? canonicalGroups(result.groups) : null;
    const actualRowPairs = result ? canonicalRowPairs(control.input,
      result.groups, result.comparisons) : null;
    const partitionMatch = actualGroups !== null &&
      JSON.stringify(actualGroups) === JSON.stringify(control.expectedGroups);
    const rowPairMatch = actualRowPairs !== null &&
      JSON.stringify(actualRowPairs) === JSON.stringify(control.expectedRowPairs);
    const record = { controlId: control.spec.id, repeat, sessionId,
      outcome: error ?? "completed", partitionMatch, rowPairMatch,
      actualGroups, expectedGroups: control.expectedGroups,
      actualRowPairs, expectedRowPairs: control.expectedRowPairs,
      response: result?.response ?? null, trace: result?.trace ?? null,
      comparisons: result?.comparisons ?? null,
      historianInvocations: control.invocations, privateStdout: logs };
    await writeFile(resolve(out, `${control.spec.id}-${repeat}.json`), JSON.stringify(record),
      { flag: "wx", mode: 0o600 });
    summaries.push({ controlId: control.spec.id, repeat, sessionId,
      outcome: record.outcome, partitionMatch, rowPairMatch,
      historianInvocations: control.invocations.length });
  }
  await writeFile(resolve(out, "summary.json"), JSON.stringify({ casesHash,
    expectedHash, model, installed, summaries }), { flag: "wx", mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ out, summaries })}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1; });
