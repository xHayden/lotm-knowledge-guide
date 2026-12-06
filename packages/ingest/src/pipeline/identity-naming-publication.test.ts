import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { books, documents, entityNames, evidenceSpans, ingestionRuns, modelVersions, searchDocuments, sourceBlocks } from "@lotm/db";
import { openScratchDatabase } from "@lotm/db/test-support/live-database";
import { createReaderScope, loadEntityDesignationNames, loadVisiblePreferredNameRows, reviewedDesignationSql } from "@lotm/db/reader";
import { getConfig } from "../config";
import { sha256 } from "../lib/hash";
import { publishChapter } from "./ingest";
import type { Historian } from "./historian";
import type { ExtractionOutput } from "./contracts";

vi.mock("./ollama", async original => ({ ...await original<typeof import("./ollama")>(),
  embedTexts: vi.fn(async (_config, texts: string[]) => texts.map(() => [1, ...Array(1023).fill(0)])),
}));

// Opt-in local integration: DATABASE_URL must name a migrated scratch database,
// which the shared guard checks (it refuses `postgres` and run databases). All
// fixture writes (including publication's nested transaction) roll back.
describe.skipIf(process.env.NAMING_DB_TEST !== "1")("reviewed naming SQL publication", () => {
  it.each(["1", "0"] as const)("preserves the reviewed contract and legacy rollback (flag %s)", async flag => {
    const config = { ...getConfig(), IDENTITY_REVIEW_DESIGNATION_SCOPE: flag, IDENTITY_REVIEW_PERSISTENT_CONTEXT: "0" as const };
    const { db, connection } = await openScratchDatabase(config.DATABASE_URL);
    const bookId = randomUUID(), rollback = new Error("EXPECTED_NAMING_FIXTURE_ROLLBACK");
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_MODEL_CALLS_IN_PUBLICATION_TEST"));
    try {
      await expect(db.transaction(async transaction => {
        await transaction.insert(books).values({ id: bookId, slug: `naming-test-${bookId}`, title: "Private naming fixture", parsedThroughChapter: 2, publishedThroughChapter: 1 });
        const modelId = randomUUID(), embeddingId = randomUUID();
        await transaction.insert(modelVersions).values([
          { id: modelId, role: "extraction", provider: "fixture", modelTag: bookId, configurationHash: bookId, configuration: { identityReviewObjectNaming: flag === "1" } },
          { id: embeddingId, role: "embedding", provider: "fixture", modelTag: bookId, configurationHash: bookId, dimensions: 1024 },
        ]);
        const source = "The original Corren died. The other Corren was a dockhand.";
        const documentId = randomUUID(), blockId = randomUUID(), runId = randomUUID();
        await transaction.insert(documents).values({ id: documentId, bookId, spineIndex: 1, sourcePath: "fixture-1", kind: "chapter", canonicalChapter: 2, contentHash: sha256(source), normalizedText: source, parseState: "parsed" });
        await transaction.insert(sourceBlocks).values({ id: blockId, documentId, blockId: "b0", order: 0, kind: "paragraph", exactText: source, startCodePoint: 0, endCodePoint: source.length, textHash: sha256(source) });
        await transaction.insert(ingestionRuns).values({ id: runId, bookId, documentId, chapter: 2, stage: "extract", state: "running", modelVersionId: modelId });
        const output: ExtractionOutput = {
          entities: [
            { candidateId: "e0", ref: "new:0", preferredName: "original Corren", nameKind: "name", kind: "person", blockId: "b0", evidenceQuote: "The original Corren died." },
            { candidateId: "e1", ref: "new:1", preferredName: "Corren the dockhand", nameKind: "name", kind: "person", blockId: "b0", evidenceQuote: "The other Corren was a dockhand." },
          ],
          aliases: [
            { candidateId: "a0", entityRef: "new:0", name: "Corren", nameKind: "alias", blockId: "b0", evidenceQuote: "The original Corren died." },
            { candidateId: "a1", entityRef: "new:1", name: "Corren", nameKind: "alias", blockId: "b0", evidenceQuote: "The other Corren was a dockhand." },
          ], observations: [], relationships: [], details: [],
        };
        await publishChapter({ db: transaction as unknown as typeof db, config, bookId, documentId, chapter: 2, runId,
          modelVersionId: modelId, embeddingModelVersionId: embeddingId, documentContentHash: sha256(source),
          blocks: [{ databaseId: blockId, id: "b0", order: 0, kind: "paragraph", text: source, textHash: sha256(source), startCodePoint: 0, endCodePoint: source.length }],
          output, kindAssignments: [], mentionBindings: [], reviewedIdentityContext: null,
          historian: {} as Historian });
        await transaction.execute(sql`set constraints all immediate`);
        const rows = await transaction.select({ name: entityNames.displayName, kind: entityNames.nameKind, entityId: entityNames.entityId, reviewed: reviewedDesignationSql(), quoteHash: evidenceSpans.exactTextHash })
          .from(entityNames).innerJoin(evidenceSpans, eq(evidenceSpans.id, entityNames.evidenceSpanId)).where(eq(entityNames.bookId, bookId));
        expect(rows).toHaveLength(4);
        expect(rows.every(row => row.reviewed === (flag === "1"))).toBe(true);
        expect(rows.find(row => row.name === "original Corren")?.kind).toBe(flag === "1" ? "name" : "provisional");
        const ids = [...new Set(rows.map(row => row.entityId))];
        expect(ids).toHaveLength(2);
        const scope = createReaderScope({ bookId, bookSlug: `naming-test-${bookId}`, requestedChapter: 2, publishedThroughChapter: 2 });
        const preferred = await loadVisiblePreferredNameRows(transaction as unknown as typeof db, scope);
        expect(preferred).toHaveLength(2);
        if (flag === "1") expect(preferred.map(row => row.name)).toContain("original Corren");
        // Legacy provisional/alias rows share the same span here; their UUID
        // tie-break is intentionally unspecified. The downgrade above is the
        // rollback assertion, not a fabricated deterministic heading result.
        const names = await loadEntityDesignationNames(transaction as unknown as typeof db, scope, ids);
        expect(names.filter(row => row.name === "Corren")).toHaveLength(2);
        expect(await loadVisiblePreferredNameRows(transaction as unknown as typeof db, createReaderScope({ ...scope, requestedChapter: 1 }))).toEqual([]);
        const searchable = await transaction.select({ title: searchDocuments.title }).from(searchDocuments).where(and(eq(searchDocuments.bookId, bookId), eq(searchDocuments.visibleFromChapter, 2)));
        expect(searchable.map(row => row.title).sort()).toEqual(["Corren", "Corren", "Corren the dockhand", "original Corren"].sort());
        expect(fetch).not.toHaveBeenCalled();
        throw rollback;
      })).rejects.toBe(rollback);
      expect(await db.select({ id: books.id }).from(books).where(eq(books.id, bookId))).toEqual([]);
    } finally { fetch.mockRestore(); await connection.end(); }
  });
});
