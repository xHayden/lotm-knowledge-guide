import { afterEach, describe, expect, it, vi } from "vitest";
import { Historian } from "../pipeline/historian";

// c7c4634: `identity-batched freeze` read distinctions with its own query of
// reviewed_identity_distinctions (entity pairs, subject-first orientation).
// Production loads each referent's candidate-set distinctions through the
// historian, which keeps the stored orientation and also returns pairs that
// reach a candidate through a joined identity component. Frozen chapters
// therefore did not reproduce production's priorDistinctions. The freezer now
// reads through Historian.createReadOnly(...).loadReviewedIdentityContextForEntities.
//
// Every database read is served from memory: a fake read-only transaction
// answers the freezer's queries, and the read-only historian is a fake that
// returns stored distinctions. The private eval directory is in memory too.
// No database or model is reached; every fixture is invented.

const files = vi.hoisted(() => new Map<string, string>());
const EVAL_SEGMENT = "/.data/identity-batched-eval/";

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  const isEval = (path: unknown) => typeof path === "string" && (path.includes(EVAL_SEGMENT) || path.endsWith("/.data/identity-batched-eval"));
  const mkdir = (async (path: unknown, ...rest: unknown[]) => {
    if (!isEval(path)) return (original.mkdir as (...args: unknown[]) => unknown)(path, ...rest);
    return undefined;
  }) as typeof original.mkdir;
  const writeFile = (async (path: unknown, data: unknown, ...rest: unknown[]) => {
    if (!isEval(path)) return (original.writeFile as (...args: unknown[]) => unknown)(path, data, ...rest);
    files.set((path as string).slice((path as string).indexOf(EVAL_SEGMENT) + EVAL_SEGMENT.length), String(data));
  }) as typeof original.writeFile;
  return { ...original, default: { ...original, mkdir, writeFile }, mkdir, writeFile };
});

const E = {
  pier: "00000000-0000-4000-8000-000000000001",
  lighthouse: "00000000-0000-4000-8000-000000000002",
  beacon: "00000000-0000-4000-8000-000000000003",
  // Joined into the lighthouse's identity component in an earlier chapter.
  lamp: "00000000-0000-4000-8000-000000000009",
};

// What the database holds: two reviewed distinctions. The second was recorded
// against a member of the lighthouse's joined component, so an entity-pair
// query for the chapter's priors cannot return it.
const storedDistinctions = [
  { left_entity_id: E.lighthouse, right_entity_id: E.pier, subject_entity_id: E.pier, visible_from_chapter: 1 },
  { left_entity_id: E.beacon, right_entity_id: E.lamp, subject_entity_id: E.beacon, visible_from_chapter: 2 },
];

const card = (index: number, name: string, exactMatch: boolean) => ({
  candidateHandle: `candidate:${index}`, name, kind: "place", exactMatch, knownDesignations: [name],
});
const text = "Ilsa Corran walked from the Saltglass Pier toward the Tern Lighthouse.";
const decisions = [
  {
    referent_candidate_id: "cand-pier", block_id: "blk-1", proposed_name: "Saltglass Pier", proposed_kind: "place",
    evidence_quote: "the Saltglass Pier", book_id: "book-1",
    candidate_set: [card(0, "Saltglass Pier", true), card(1, "Tern Lighthouse", false)],
    historian_candidates: [{ entityRef: E.pier }, { entityRef: E.lighthouse }],
  },
  {
    referent_candidate_id: "cand-lighthouse", block_id: "blk-1", proposed_name: "Tern Lighthouse", proposed_kind: "place",
    evidence_quote: "the Tern Lighthouse", book_id: "book-1",
    candidate_set: [card(0, "Tern Lighthouse", true), card(1, "Tern Beacon", false)],
    historian_candidates: [{ entityRef: E.lighthouse }, { entityRef: E.beacon }],
  },
];

function fakeSql(strings: TemplateStringsArray, ...values: unknown[]) {
  const query = strings.join("?").replace(/\s+/gu, " ");
  if (query.includes("from knowledge.entity_resolution_decisions where current_chapter")) return Promise.resolve([{ ingestion_run_id: "run-1" }]);
  if (query.includes("from knowledge.entity_resolution_decisions d")) return Promise.resolve(decisions);
  if (query.includes("from source.source_blocks")) {
    return Promise.resolve([{ block_id: "blk-1", block_order: 0, exact_text: text, document_id: "doc-1" }]);
  }
  if (query.includes("from knowledge.reviewed_identity_distinctions")) {
    // The rows Postgres would return: both endpoints among the requested ids.
    const ids = new Set(values.find(Array.isArray) as string[]);
    return Promise.resolve(storedDistinctions.filter((row) => ids.has(row.left_entity_id) && ids.has(row.right_entity_id)));
  }
  if (query.includes("from knowledge.reviewed_identity_occurrences")) return Promise.resolve([]);
  if (query.includes("from knowledge.entity_names")) return Promise.resolve([]);
  return Promise.reject(new Error(`unexpected freezer query: ${query}`));
}
fakeSql.array = (values: unknown[]) => values;

vi.mock("@lotm/db", async (importOriginal) => ({
  ...await importOriginal<typeof import("@lotm/db")>(),
  createDatabase: () => ({
    db: {},
    connection: {
      begin: async (_mode: string, run: (sql: typeof fakeSql) => Promise<unknown>) => run(fakeSql),
      end: async () => undefined,
    },
  }),
}));

vi.mock("./schema-probe", async (importOriginal) => ({
  ...await importOriginal<typeof import("./schema-probe")>(),
  loadAuditSchema: async () => ({}),
  reviewedIdentitySourceStorage: () => ({ storage: "source_sets" }),
}));

// The historian's reviewed context for one candidate set: each stored
// distinction whose endpoints (or their joined components) are among the
// candidates, in stored orientation, bound to the candidate entity ids.
const componentOf = (id: string) => (id === E.lamp ? E.lighthouse : id);
const readOnlyHistorian = {
  loadReviewedIdentityContextForEntities: async (ids: readonly string[]) => ({
    distinctions: storedDistinctions
      .map((row) => ({ left: componentOf(row.left_entity_id), right: componentOf(row.right_entity_id), ch: row.visible_from_chapter }))
      .filter((row) => ids.includes(row.left) && ids.includes(row.right))
      .map((row) => ({ leftCandidateId: row.left, rightCandidateId: row.right, visibleFromChapter: row.ch })),
  }),
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  files.clear();
});

describe("identity-batched freeze: distinctions", () => {
  it("freezes the distinctions production's historian loads, in stored orientation, including joined components", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://fixture.invalid:5432/invented");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
    const createReadOnly = vi.spyOn(Historian, "createReadOnly").mockResolvedValue(readOnlyHistorian as unknown as Historian);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const argv = process.argv;
    process.argv = [argv[0]!, "identity-batched-cli", "freeze", "--chapter", "3", "--out", "invented-freeze"];
    try {
      await import("./identity-batched-cli");
    } finally {
      process.argv = argv;
    }

    const input = JSON.parse(files.get("invented-freeze/inputs/chapter-3.json")!) as {
      priors: Array<{ p: string; name: string }>;
      distinctions: unknown[];
    };
    expect(input.priors.map((prior) => [prior.p, prior.name])).toEqual([
      ["p1", "Saltglass Pier"], ["p2", "Tern Lighthouse"], ["p3", "Tern Beacon"],
    ]);
    // Latest chapter first; each pair as the historian stored it.
    expect(input.distinctions).toEqual([{ a: "p3", b: "p2", ch: 2 }, { a: "p2", b: "p1", ch: 1 }]);
    expect(createReadOnly).toHaveBeenCalledWith(expect.anything(), expect.anything(), 2, "book-1");
  });
});
