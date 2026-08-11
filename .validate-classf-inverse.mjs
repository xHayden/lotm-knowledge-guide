// Class F remedy validation: apply the proposed safe subject-first inverse
// rendering for incoming relationships at pageClaims time, re-run the
// production ownable gate, and for every entity that flips gated->ungated,
// build the deterministic editorial article from the transformed claims.
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import { createReaderScope } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/scope.ts";
import { loadVisiblePreferredNameRows } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/topics.ts";
import { getEntityPage } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/reader/repository.ts";
import {
  pageClaims,
  isOwnableEditorialClaim,
  buildDeterministicEditorialArticle,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/snapshots.ts";
import {
  statementDefinesSubject,
  mentionsTopicName,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/editorial/src/index.ts";

// ---- PROPOSED safe converse templates (mechanical: keyed on the predicate
// schema value; copular by construction so statementDefinesSubject passes).
// Default-deny: any predicate not listed keeps today's contextual rendering.
const safeInverseTemplates = new Map([
  ["owns_or_operates", (s, x) => `${s} is owned or operated by ${x}.`],
  ["is_located_at", (s, x) => `${s} is the location of ${x}.`],
  ["is_located_in", (s, x) => `${s} is the location of ${x}.`],
  ["is_on", (s, x) => `${s} is the location of ${x}.`],
  ["is_part_of", (s, x) => `${s} contains ${x}.`],
  ["is_the_master_of", (s, x) => `${s} is under the mastery of ${x}.`],
  ["placed_under_protection_of", (s, x) => `${s} is under the protection of ${x}.`],
  ["initiator_of", (s, x) => `${s} is initiated by ${x}.`],
  ["has_address_at", (s, x) => `${s} is the address of ${x}.`],
  ["was_consul_of", (s, x) => `${s} is where ${x} served as Consul.`],
]);

function safeSubjectFirstInverse(input) {
  const { statement, predicate, direction, relatedTopicName, subjectName } =
    input;
  if (direction !== "incoming" || !statement) return null;
  if (statementDefinesSubject(statement, subjectName)) return null;
  const template = safeInverseTemplates.get(
    predicate.trim().toLocaleLowerCase(),
  );
  if (!template) return null;
  // The edge sentence itself must name the subject: a mis-resolved edge whose
  // text talks about a different object never grounds an inverse.
  if (!mentionsTopicName(statement, subjectName)) return null;
  const subject = `${subjectName.charAt(0).toLocaleUpperCase()}${subjectName.slice(1)}`;
  return template(subject, relatedTopicName);
}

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
const names = await loadVisiblePreferredNameRows(db, scope, {
  entityIds: entityRows.map((r) => r.id),
});
const nameByEntity = new Map(names.map((n) => [n.entityId, n]));

const regained = [];
let stillGated = 0;
let gatedBefore = 0;
let changedStatementsOnUngatedPages = 0;
const seen = new Set();
const templateOutputsFailingDefines = [];
for (const row of entityRows) {
  const name = nameByEntity.get(row.id);
  if (!name) continue;
  const page = await getEntityPage(db, scope, name.slug, {
    nameUnion: false,
  });
  if (!page || seen.has(page.topic.entityId)) continue;
  seen.add(page.topic.entityId);
  const subjectName = page.topic.sourceName ?? page.topic.name;
  const claims = pageClaims(page);
  const ownableBefore = claims.filter((c) =>
    isOwnableEditorialClaim(c, subjectName),
  );

  // Proposed transform: recompute the relationship claims with inverses.
  const relById = new Map(page.relationships.map((r) => [r.id, r]));
  const inverses = [];
  const transformed = claims.map((claim) => {
    if (claim.kind !== "relationship" || !claim.contextual) return claim;
    const rel = relById.get(claim.id);
    if (!rel || rel.direction !== "incoming") return claim;
    const inverse = safeSubjectFirstInverse({
      statement: rel.text,
      predicate: rel.predicate,
      direction: rel.direction,
      relatedTopicName: rel.relatedTopic.name,
      subjectName,
    });
    if (!inverse) return claim;
    if (!statementDefinesSubject(inverse, subjectName)) {
      templateOutputsFailingDefines.push({ subjectName, inverse });
    }
    inverses.push({
      predicate: rel.predicate,
      original: rel.text,
      inverse,
      evidence: claim.quote,
      chapter: claim.chapter,
    });
    return { ...claim, statement: inverse, contextual: false };
  });
  const ownableAfter = transformed.filter((c) =>
    isOwnableEditorialClaim(c, subjectName),
  );
  if (ownableBefore.length > 0) {
    if (inverses.length > 0) changedStatementsOnUngatedPages += 1;
    continue;
  }
  gatedBefore += 1;
  if (ownableAfter.length === 0) {
    stillGated += 1;
    continue;
  }
  const article = buildDeterministicEditorialArticle({
    entityId: page.topic.entityId,
    name: subjectName,
    kind: page.topic.kind ?? "unknown",
    chapter,
    names: [],
    needsSnapshot: true,
    needsPresentation: false,
    previousSummary: null,
    previousKeyPoints: [],
    claims: transformed,
    currentClaimIds: ownableAfter.map((c) => c.id),
  });
  regained.push({
    subjectName,
    kind: page.topic.kind,
    slug: name.slug,
    inverses,
    ownableAfter: ownableAfter.map((c) => c.statement),
    deterministicSummary: article.summary,
  });
}

console.log(
  JSON.stringify(
    {
      chapter,
      gatedBefore,
      regainedCount: regained.length,
      stillGated,
      changedStatementsOnUngatedPages,
      templateOutputsFailingDefines,
      regained,
    },
    null,
    2,
  ),
);
await connection.end();
