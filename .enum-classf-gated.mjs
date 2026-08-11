// Class F enumeration: entities with ZERO ownable claims (gated at every
// boundary => no overview) and what their incoming relationships look like.
// Uses the production functions verbatim: getEntityPage, pageClaims,
// isOwnableEditorialClaim.
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import { createReaderScope } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/scope.ts";
import { loadVisiblePreferredNameRows } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/topics.ts";
import { getEntityPage } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/repository.ts";
import {
  pageClaims,
  isOwnableEditorialClaim,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/snapshots.ts";

const { db, connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

const [book] = await connection`
  select id, slug, published_through_chapter from source.books
  where slug = 'lord-of-the-mysteries'`;
const chapter = book.published_through_chapter;
const scope = createReaderScope({
  bookId: book.id,
  bookSlug: book.slug,
  requestedChapter: chapter,
  publishedThroughChapter: chapter,
});

const entityRows = await connection`
  select id from knowledge.entities where book_id = ${book.id}`;
const entityIds = entityRows.map((row) => row.id);
const names = await loadVisiblePreferredNameRows(db, scope, { entityIds });
const nameByEntity = new Map(names.map((n) => [n.entityId, n]));

const gated = [];
let visible = 0;
const seenEntityIds = new Set();
for (const entityId of entityIds) {
  const name = nameByEntity.get(entityId);
  if (!name) continue; // not reader-visible at this chapter
  const page = await getEntityPage(db, scope, name.slug, {
    nameUnion: false,
  });
  if (!page) continue;
  if (seenEntityIds.has(page.topic.entityId)) continue;
  seenEntityIds.add(page.topic.entityId);
  visible += 1;
  const claims = pageClaims(page);
  const subjectName = page.topic.sourceName ?? page.topic.name;
  const ownable = claims.filter((claim) =>
    isOwnableEditorialClaim(claim, subjectName),
  );
  if (ownable.length > 0) continue;
  gated.push({
    entityId: page.topic.entityId,
    slug: name.slug,
    subjectName,
    kind: page.topic.kind,
    totalClaims: claims.length,
    incomingRelationships: page.relationships
      .filter((rel) => rel.direction === "incoming")
      .map((rel) => ({
        predicate: rel.predicate,
        text: rel.text,
        chapter: rel.chapter,
        relatedTopic: rel.relatedTopic.name,
        status: rel.status,
        importance: rel.importance,
      })),
    outgoingRelationships: page.relationships
      .filter((rel) => rel.direction === "outgoing")
      .map((rel) => ({ predicate: rel.predicate, text: rel.text })),
    contextualMentions: page.contextualMentions.map((m) => ({
      source: m.sourceTopic.name,
      text: m.text,
    })),
    observationCount: page.observations.length,
    structuredCount: page.structuredDetails.length,
  });
}

console.log(
  JSON.stringify(
    {
      chapter,
      visibleEntities: visible,
      gatedCount: gated.length,
      gated,
    },
    null,
    2,
  ),
);
await connection.end();
