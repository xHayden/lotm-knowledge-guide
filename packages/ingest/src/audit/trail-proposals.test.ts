import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditRecord, auditScope } from "@lotm/llm/audit";
import { sha256 } from "../lib/hash";
import { completedCoverageWorkItem } from "../pipeline/coverage";
import { projectExtractionProposals, readExtractionProposals } from "./trail-proposals";

// Invented fixture: a ferry crossing with a pilot, a toll and a lantern.
const quotes = { pilot: "Odo poled the ferry across.", toll: "The crossing cost one bead." };
const requestRegistry = [
  { ref: "current:0", preferredName: "Odo", names: ["Odo"], kind: "person" },
  { ref: "current:1", preferredName: "bead", names: ["bead"], kind: "item" },
];
const resolvedRegistry = [
  { ref: "prior:0", preferredName: "Odo", names: ["Odo"], kind: "person" },
  { ref: "new:c0:primary:bead", preferredName: "bead", names: ["bead"], kind: "item" },
];

function chapterCheckpoints() {
  completedCoverageWorkItem({
    windowIndex: 0, protocol: "entity_inventory", targetBlockIds: ["b1", "b2"], contextBlockIds: [],
    request: { currentChapterRegistry: [] },
    output: { entities: [{ candidateId: "entity:bead", ref: "new:bead", preferredName: "bead", kind: "item",
      nameKind: "provisional", blockId: "b2", evidenceQuote: quotes.toll }], aliases: [] },
    cacheHit: false, candidateCount: 1, acceptedCount: 1,
  });
  completedCoverageWorkItem({
    windowIndex: 0, protocol: "entity_recall", targetBlockIds: ["b1", "b2"], contextBlockIds: [],
    request: { referentGaps: [] },
    output: { entities: [], aliases: [], gapResolutions: [], unresolvedGapIds: [] },
    cacheHit: false, candidateCount: 0, acceptedCount: 0,
    auditPayload: {
      referentGaps: [{ gapId: "gap:b2:4", blockId: "b2", startCodePoint: 4, endCodePoint: 12,
        exactText: "Crossing", normalizedText: "crossing" }],
      gapResolutions: [{ gapId: "gap:b2:4", disposition: "no_durable_referent", rationale: "An action, not an object." }],
      unresolvedGapIds: [], rejectedResolutionCount: 0,
    },
  });
  completedCoverageWorkItem({
    windowIndex: 0, protocol: "observations", targetBlockIds: ["b1", "b2"], contextBlockIds: [],
    request: { currentChapterRegistry: requestRegistry },
    output: { observations: [
      { candidateId: "c0:observation:obs:crossing-cost", readerText: "The crossing costs one bead.",
        importance: "context", epistemicStatus: "observed", confidence: 0.9, blockId: "b2",
        evidenceQuote: quotes.toll, entityRef: "new:c0:primary:bead" },
      { candidateId: "c0:observation:obs:pilot", readerText: "Odo pilots the ferry.",
        importance: "context", epistemicStatus: "observed", confidence: 0.9, blockId: "b1",
        evidenceQuote: quotes.pilot, entityRef: "prior:0" },
    ] },
    cacheHit: true, candidateCount: 3, acceptedCount: 2,
  });
  completedCoverageWorkItem({
    windowIndex: 0, protocol: "targeted_gleaning", targetBlockIds: ["b1", "b2"], contextBlockIds: [],
    request: { currentChapterRegistry: requestRegistry, coverageGaps: [{ gapId: "claim:b1", kind: "claim",
      required: true, blockId: "b1", startCodePoint: 0, endCodePoint: 3, exactText: "Odo",
      normalizedText: "odo", candidateRefs: [{ ref: "current:0", preferredName: "Odo" }] }] },
    output: { gapResolutions: [{ gapId: "claim:b1", disposition: "claim_proposed", rationale: "Covered." }],
      observations: [], relationships: [{ candidateId: "c0:gleaning-relationship:rel:pays",
        readerText: "Odo is paid in beads.", importance: "context", epistemicStatus: "observed", confidence: 0.8,
        blockId: "b2", evidenceQuote: quotes.toll, subjectRef: "prior:0", predicate: "paid_in",
        objectRef: "new:c0:primary:lantern" }], details: [] },
    cacheHit: false, candidateCount: 1, acceptedCount: 1,
  });
  auditRecord("component_review_input", { output: {}, registry: resolvedRegistry,
    standaloneObservationCandidateIds: [] });
}

const temporary: string[] = [];
afterEach(async () => {
  for (const directory of temporary.splice(0)) await rm(directory, { recursive: true, force: true });
});

// Session initialization snapshots the implementation files, as in trail.test.ts.
describe("extraction proposals trail view", { timeout: 30_000 }, () => {
  it("reads one chapter's recorded passes with named bindings, gap dispositions and no quotes", async () => {
    const root = await mkdtemp(join(tmpdir(), "lotm-proposals-test-"));
    temporary.push(root);
    const directory = join(root, "archive");
    const sessionId = randomUUID();
    const runId = randomUUID();
    await auditScope({ directory, enabled: true, sessionId, context: { book: "fixture", chapter: 2,
      ingestionRunId: runId } }, async () => chapterCheckpoints());
    // Another chapter of the same session is not read.
    await auditScope({ directory, enabled: true, sessionId, context: { book: "fixture", chapter: 3,
      ingestionRunId: randomUUID() } }, async () => chapterCheckpoints());

    const view = readExtractionProposals({ trailDirectory: directory, session: sessionId.slice(0, 8), chapter: 2 });
    expect(view.sessionId).toBe(sessionId);
    expect(view.coverage).toMatchObject({ unparsedCheckpoints: [], missingPayloads: [] });
    expect(view.runs).toHaveLength(1);
    const [run] = view.runs;
    expect(run).toMatchObject({ ingestionRunId: runId,
      registry: { refs: 2, packetHandles: "aligned", unregisteredRefs: ["new:c0:primary:lantern"] } });
    const [inventory, recall, observations, gleaning] = run!.passes;
    expect(inventory).toMatchObject({ protocol: "entity_inventory", window: 0, candidateCount: 1,
      entities: [{ candidateId: "entity:bead", name: "bead", kind: "item", nameKind: "provisional",
        blockId: "b2", quoteSha256: sha256(quotes.toll) }] });
    expect(recall).toMatchObject({ protocol: "entity_recall", referentGaps: { resolutionsWithoutGap: [],
      gaps: [{ gapId: "gap:b2:4", blockId: "b2", text: "Crossing", disposition: "no_durable_referent",
        rationale: "An action, not an object." }] } });
    expect(observations).toMatchObject({ protocol: "observations", cacheHit: true, candidateCount: 3,
      acceptedCount: 2, claims: [
        { kind: "observation", candidateId: "c0:observation:obs:crossing-cost",
          owner: { ref: "new:c0:primary:bead", name: "bead", kind: "item", handle: "current:1" },
          readerText: "The crossing costs one bead.", blockId: "b2", quoteSha256: sha256(quotes.toll) },
        { owner: { ref: "prior:0", name: "Odo", handle: "current:0" } },
      ] });
    expect(gleaning).toMatchObject({ protocol: "targeted_gleaning",
      coverageGaps: { gaps: [{ gapId: "claim:b1", kind: "claim", required: true, text: "Odo",
        disposition: "claim_proposed" }] },
      claims: [{ kind: "relationship", predicate: "paid_in", owner: { name: "Odo" },
        other: { ref: "new:c0:primary:lantern", name: null, handle: null } }] });
    expect(JSON.stringify(view)).not.toContain(quotes.toll);
    expect(JSON.stringify(view)).not.toContain(quotes.pilot);
    expect(() => readExtractionProposals({ trailDirectory: directory, session: "ffffffff", chapter: 2 }))
      .toThrow("AUDIT_PROPOSALS_SESSION_NOT_FOUND");
  });

  it("withholds packet handles when the two registries do not align, and reports unparsed checkpoints", () => {
    const view = projectExtractionProposals({ sessionId: "s", chapter: 1, records: [
      { sequence: 2, type: "component_review_input", ingestionRunId: "run",
        payload: { registry: [...resolvedRegistry].reverse() } },
      { sequence: 1, type: "coverage_work_completed", ingestionRunId: "run", payload: {
        item: { protocol: "observations", windowIndex: 0, targetBlockIds: [] },
        request: { currentChapterRegistry: requestRegistry },
        output: { observations: [{ candidateId: "c0:observation:obs:a", entityRef: "prior:0", blockId: "b1" }] } } },
      { sequence: 3, type: "coverage_work_completed", ingestionRunId: "run", payload: { item: { protocol: 7 } } },
    ] });
    expect(view.coverage.unparsedCheckpoints).toEqual([3]);
    expect(view.runs[0]).toMatchObject({ registry: { packetHandles: "not_aligned" }, passes: [{ claims: [
      { owner: { ref: "prior:0", name: "Odo", handle: null }, quoteSha256: null }] }] });
    const unnamed = projectExtractionProposals({ sessionId: "s", chapter: 1, records: [
      { sequence: 1, type: "coverage_work_completed", ingestionRunId: null, payload: {
        item: { protocol: "observations", windowIndex: 0, targetBlockIds: [] },
        output: { observations: [{ candidateId: "c0:observation:obs:a", entityRef: "prior:0" }] } } },
    ] });
    expect(unnamed.runs[0]).toMatchObject({ ingestionRunId: null,
      registry: { refs: 0, packetHandles: "registry_not_recorded", unregisteredRefs: [] },
      passes: [{ claims: [{ owner: { ref: "prior:0", name: null } }] }] });
  });
});
