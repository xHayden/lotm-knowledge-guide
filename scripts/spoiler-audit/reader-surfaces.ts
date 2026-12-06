/**
 * Binds the spoiler differential to a throwaway clone of a run database.
 *
 * Each arm is one transaction that is always rolled back, so every chapter
 * starts from the pristine clone. The truncated arm first deletes every row a
 * reader at Chapter N could not have had: every row of a `knowledge`/`reader`
 * table whose `visible_from_chapter` exceeds N (tables found by catalog query)
 * plus the fixed list below. Both arms then re-run the reader slug projection,
 * so URLs are computed by this checkout at that corpus extent.
 *
 * The surfaces are the reader's own repository and `src/lib` functions, called
 * with the arm's transaction. No model is called: digests and recaps are read
 * from storage (recaps with no writer configured), and semantic search uses
 * stored embeddings as query vectors instead of the embedder.
 *
 * Import this module only after DATABASE_URL points somewhere harmless:
 * `src/lib/importance.ts` opens the app's lazy pool at import, and every
 * surface here must read the arm's transaction, never that pool.
 */
import { sql } from "drizzle-orm";
import {
  getAllReaderTopics,
  getEntityPage,
  getMentionedReaderTopics,
  getReaderGraph,
  getReaderImages,
  identityPredicateValues,
  isIdentityPredicate,
  loadVisibleReaderTopics,
  projectArtifactSlugs,
  resolveReaderScope,
  searchReaderKnowledge,
  suggestReaderTopics,
  type Database,
  type ReaderEntityPage,
  type ReaderRelationship,
  type ReaderScope,
} from "@lotm/db";
import {
  articleMilestones,
  digestInput,
  digestInputHash,
  getChapterRecap,
  readEntityDigest,
} from "@lotm/reader-gen";
import * as connections from "../../src/lib/connections";
import { readerTopicSignals } from "../../src/lib/importance";
import type { Arm, RecordSurface, SpoilerDifferentialPlan } from "./differential";

type Row = Record<string, unknown>;

async function rows(database: Database, query: ReturnType<typeof sql>): Promise<Row[]> {
  return Array.from(await database.execute(query)) as Row[];
}

/** Deletes that follow no `visible_from_chapter` column, in foreign-key-safe order. */
const BEFORE_VISIBLE_DELETES = [
  {
    requires: ["knowledge.entity_presentation_builds", "knowledge.entity_presentations"],
    statement:
      "delete from knowledge.entity_presentation_builds b using knowledge.entity_presentations p where p.id = b.presentation_id and p.visible_from_chapter > :N",
  },
];
const AFTER_VISIBLE_DELETES = [
  {
    requires: ["knowledge.artifact_dependencies"],
    statement: "delete from knowledge.artifact_dependencies where input_visible_from_chapter > :N",
  },
  {
    requires: ["knowledge.claim_adjudications", "knowledge.ingestion_runs"],
    statement:
      "delete from knowledge.claim_adjudications a using knowledge.ingestion_runs r where r.id = a.ingestion_run_id and r.chapter > :N",
  },
  {
    requires: ["knowledge.entity_kind_assignment_evidence", "knowledge.evidence_spans", "knowledge.ingestion_runs"],
    statement:
      "delete from knowledge.entity_kind_assignment_evidence e using knowledge.evidence_spans s join knowledge.ingestion_runs r on r.id = s.extraction_run_id where s.id = e.evidence_span_id and r.chapter > :N",
  },
  {
    requires: ["knowledge.evidence_spans", "knowledge.ingestion_runs"],
    statement:
      "delete from knowledge.evidence_spans s using knowledge.ingestion_runs r where r.id = s.extraction_run_id and r.chapter > :N",
  },
  { requires: ["knowledge.entities"], statement: "delete from knowledge.entities where origin_chapter > :N" },
  { requires: ["knowledge.ingestion_runs"], statement: "delete from knowledge.ingestion_runs where chapter > :N" },
  { requires: ["reader.entity_digests"], statement: "delete from reader.entity_digests where as_of_chapter > :N" },
  { requires: ["reader.chapter_recaps"], statement: "delete from reader.chapter_recaps where chapter > :N" },
  {
    requires: ["source.documents"],
    statement: "delete from source.documents where kind = 'chapter' and canonical_chapter > :N",
  },
  {
    requires: ["source.books"],
    statement:
      "update source.books set published_through_chapter = least(published_through_chapter, :N), reader_through_chapter = least(reader_through_chapter, :N)",
  },
];

/** Integer chapter columns that are not a chapter boundary: a position and a count. */
const NOT_A_BOUNDARY = new Set(["sequence_in_chapter", "expected_chapters"]);

export interface TruncationPlan {
  /** Tables whose user triggers (published-row immutability, provenance asserts) are disabled in the arm. */
  triggerTables: string[];
  /** Statements in order; `:N` is the chapter. */
  statements: string[];
  /** Fixed deletes skipped because a table they need is absent from this schema. */
  skipped: string[];
  /** `schema.table.column` for every integer chapter column, checked for residue after truncation. */
  chapterColumns: string[];
}

/** Catalog names only; built once per clone. */
export async function truncationPlan(database: Database): Promise<TruncationPlan> {
  const tables = new Set(
    (await rows(database, sql`
      select n.nspname || '.' || c.relname as name from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('knowledge', 'reader', 'source') and c.relkind in ('r', 'p')`)).map((row) => String(row.name)),
  );
  const triggerTables = (await rows(database, sql`
    select distinct n.nspname || '.' || c.relname as name from pg_catalog.pg_trigger g
      join pg_catalog.pg_class c on c.oid = g.tgrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where not g.tgisinternal and n.nspname in ('knowledge', 'reader', 'source')
     order by 1`)).map((row) => String(row.name));
  const chapterColumns = (await rows(database, sql`
    select c.table_schema || '.' || c.table_name || '.' || c.column_name as name
      from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
     where t.table_type = 'BASE TABLE' and c.table_schema in ('knowledge', 'reader', 'source')
       and c.column_name like '%chapter%' and c.data_type in ('integer', 'smallint', 'bigint')
     order by 1`))
    .map((row) => String(row.name))
    .filter((name) => !NOT_A_BOUNDARY.has(name.split(".")[2] ?? ""));
  const visibleFromTables = chapterColumns
    .filter((name) => name.endsWith(".visible_from_chapter") && !name.startsWith("source."))
    .map((name) => name.slice(0, -".visible_from_chapter".length));
  const statements: string[] = [];
  const skipped: string[] = [];
  const add = (entries: typeof AFTER_VISIBLE_DELETES) => {
    for (const entry of entries) {
      if (entry.requires.every((table) => tables.has(table))) statements.push(entry.statement);
      else skipped.push(entry.statement);
    }
  };
  add(BEFORE_VISIBLE_DELETES);
  for (const table of visibleFromTables) statements.push(`delete from ${table} where visible_from_chapter > :N`);
  add(AFTER_VISIBLE_DELETES);
  return { triggerTables, statements, skipped, chapterColumns };
}

function chapterSql(statement: string, chapter: number) {
  if (!Number.isSafeInteger(chapter) || chapter < 1) throw new Error("SPOILER_AUDIT_BAD_CHAPTER");
  return sql.raw(statement.replaceAll(":N", String(chapter)));
}

/** Rows still above `chapter` after truncation, per chapter column; only nonzero counts. */
async function truncationResidue(tx: Database, plan: TruncationPlan, chapter: number) {
  const residue: Record<string, number> = {};
  for (const name of plan.chapterColumns) {
    const [schema, table, column] = name.split(".");
    const [row] = await rows(tx, chapterSql(`select count(*)::int as c from ${schema}.${table} where ${column} > :N`, chapter));
    const count = Number(row?.c ?? 0);
    if (count > 0) residue[name] = count;
  }
  return residue;
}

export interface ArmContext {
  tx: Database;
  scope: ReaderScope;
}

class Rollback extends Error {}

export interface ReaderProbes {
  /** Every slug the full corpus knows (designation and projected public slugs). */
  slugs: string[];
  /** Every entity ID, for `/e/<entity id>` permalinks. */
  entityIds: string[];
  /** Name rows used as query text: identity-component names plus a few per chapter. Keyed by row ID. */
  names: Array<{ id: string; name: string }>;
  /** One stored embedding per visible-from chapter, standing in for the embedder. */
  vectors: Array<{ id: string; embedding: number[] }>;
  /** The full arm's reader topics at this chapter. */
  topics: Array<{ entityId: string; name: string }>;
  /** Chapters 1..the full corpus's reader boundary. */
  recapChapters: number[];
}

/** Relationship predicates whose endpoints make good name probes: identity and page-join edges. */
const COMPONENT_PREDICATES = [...identityPredicateValues, "holds_persona", "transmigrated_into_body_of"];
const NAMES_PER_CHAPTER = 5;
const TOPIC_SEARCH_PROBES = 25;
/** A keyword query that matches nothing, so a probe exercises only the semantic lane. */
const NO_KEYWORD_QUERY = "zzzzqx";

async function globalProbes(tx: Database, scope: ReaderScope) {
  const hasDuplicates = (await rows(tx, sql`select to_regclass('knowledge.reviewed_identity_duplicates') is not null as present`))[0]?.present === true;
  const predicates = sql.join(COMPONENT_PREDICATES.map((predicate) => sql`${predicate}`), sql`, `);
  const componentIds = sql`
    select subject_entity_id as id from knowledge.relationship_observations where predicate in (${predicates})
    union select object_entity_id from knowledge.relationship_observations where predicate in (${predicates})
    ${hasDuplicates ? sql`union select left_entity_id from knowledge.reviewed_identity_duplicates
    union select right_entity_id from knowledge.reviewed_identity_duplicates` : sql``}`;
  const nameRows = await rows(tx, sql`
    with component_names as (
      select id, display_name, 0 as part, '' as chapter_order from knowledge.entity_names
       where entity_id in (${componentIds})
    ), chapter_names as (
      select id, display_name, 1 as part, lpad(visible_from_chapter::text, 8, '0') as chapter_order from (
        select id, display_name, visible_from_chapter,
               row_number() over (partition by visible_from_chapter order by id) as rank
          from knowledge.entity_names) ranked
       where rank <= ${NAMES_PER_CHAPTER}
    )
    select distinct on (display_name) id::text as id, display_name
      from (select * from component_names union all select * from chapter_names) probes
     order by display_name, part, chapter_order, id`);
  const vectorRows = await rows(tx, sql`
    select distinct on (visible_from_chapter) id::text as id, embedding::text as embedding
      from knowledge.search_documents where embedding is not null
     order by visible_from_chapter, id`);
  return {
    slugs: (await rows(tx, sql`
      select slug from knowledge.entity_names union select slug from reader.artifact_slugs order by 1`))
      .map((row) => String(row.slug)),
    entityIds: (await rows(tx, sql`select id::text as id from knowledge.entities order by id`)).map((row) => String(row.id)),
    names: nameRows
      .map((row) => ({ id: String(row.id), name: String(row.display_name).slice(0, 300) }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    vectors: vectorRows.map((row) => ({ id: String(row.id), embedding: JSON.parse(String(row.embedding)) as number[] })),
    recapChapters: Array.from({ length: scope.publishedThroughChapter }, (_, index) => index + 1),
  };
}

/**
 * The Connections list exactly as `src/pages/e/[slug].astro` builds it. Uses
 * `articleConnectionRelationships` once `src/lib/connections.ts` exports it
 * (pending reader branch); until then, the page's inline identity filter.
 */
function articleRelationships(page: ReaderEntityPage): ReaderRelationship[] {
  const shared = (connections as {
    articleConnectionRelationships?: (relationships: readonly ReaderRelationship[], pageEntityId: string) => ReaderRelationship[];
  }).articleConnectionRelationships;
  return shared
    ? shared(page.relationships, page.topic.entityId)
    : page.relationships.filter((relationship) => !isIdentityPredicate(relationship.predicate));
}

/** Every covered reader surface at the arm's scope. */
export async function projectReaderSurfaces(
  { tx, scope }: ArmContext,
  probes: ReaderProbes,
  record: RecordSurface,
): Promise<void> {
  // Home index: headings, slugs, importance and article visibility.
  const topics = await getAllReaderTopics(tx, scope);
  const { importance, visibility } = await readerTopicSignals(scope, topics, { database: tx });
  for (const topic of topics) {
    record("index", topic.entityId, {
      topic,
      importance: importance.get(topic.entityId) ?? null,
      visibility: visibility.get(topic.entityId) ?? null,
    });
  }

  // `/e/<slug>` for every slug the full corpus knows; then, once per page,
  // its Connections list and the stored digest the article would show.
  const pages = new Map<string, ReaderEntityPage>();
  for (const slug of probes.slugs) {
    const page = await getEntityPage(tx, scope, slug);
    record("pages", slug, page);
    if (page && !pages.has(page.topic.entityId)) pages.set(page.topic.entityId, page);
  }
  for (const [entityId, page] of pages) {
    record(
      "connections",
      entityId,
      connections.buildReaderConnections(articleRelationships(page), {
        structuredConnections: page.structuredConnections ?? [],
      }),
    );
    const milestone = articleMilestones(page).filter((value) => value <= scope.chapter).at(-1);
    const digest = milestone ? await readEntityDigest(tx, entityId, milestone) : null;
    record(
      "digests",
      entityId,
      digest
        ? {
            asOfChapter: digest.asOfChapter,
            status: digest.status,
            portrait: digest.portrait,
            inputHash: digest.inputHash,
            freshAtMilestone:
              milestone === scope.chapter
                ? digest.inputHash === digestInputHash(digestInput(page, milestone))
                : null,
          }
        : null,
    );
  }

  // `/e/<entity id>` permalinks redirect to the topic visible at this chapter.
  for (const entityId of probes.entityIds) {
    const presented = await loadVisibleReaderTopics(tx, scope, { entityIds: [entityId] });
    record("permalinks", entityId, presented.topics[0] ?? null);
  }

  record("graph", "all", await getReaderGraph(tx, scope));

  // Header typeahead (limit 8, as /api/suggest).
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    record("suggest", `prefix:${letter}`, await suggestReaderTopics(tx, scope, letter, 8));
  }
  for (const name of probes.names) {
    record("suggest", `name:${name.id}`, await suggestReaderTopics(tx, scope, name.name.slice(0, 6), 8));
  }

  // Search page (limit 15) and the ask agent's search_guide shape (limit 8).
  for (const topic of probes.topics.slice(0, TOPIC_SEARCH_PROBES)) {
    record("search", `topic:${topic.entityId}`, await searchReaderKnowledge(tx, scope, { query: topic.name.slice(0, 300), embedding: null, limit: 15 }));
  }
  for (const name of probes.names) {
    record("search", `name:${name.id}`, await searchReaderKnowledge(tx, scope, { query: name.name, embedding: null, limit: 15 }));
  }
  const askQuery = probes.names[0]?.name ?? NO_KEYWORD_QUERY;
  for (const vector of probes.vectors) {
    record("search", `semantic:${vector.id}`, await searchReaderKnowledge(tx, scope, { query: NO_KEYWORD_QUERY, embedding: vector.embedding, limit: 15 }));
    record("search", `ask:${vector.id}`, await searchReaderKnowledge(tx, scope, { query: askQuery, embedding: vector.embedding, limit: 8 }));
  }

  // Prose linking over text naming every probe: visible topics and later names.
  const mentionText = [...probes.topics, ...probes.names].map((entry) => entry.name).join(". ");
  record("mentions", "all", await getMentionedReaderTopics(tx, scope, [mentionText]));

  record("images", "all", await getReaderImages(tx, scope));

  // Stored recaps through the reader-gen gate, with no writer configured.
  for (const chapter of probes.recapChapters) {
    record("recaps", `chapter:${chapter}`, await getChapterRecap(tx, scope, chapter, null));
  }
}

export interface ReaderSpoilerAudit {
  plan: SpoilerDifferentialPlan<ArmContext, ReaderProbes>;
  truncation: TruncationPlan;
  /** Per chapter: rows the truncated arm still holds above that chapter, by column. */
  residue: Map<number, Record<string, number>>;
  /** How many chapter-independent probes of each kind were used (after the first chapter). */
  probeCounts(): Record<string, number>;
}

/** The differential over the reader surfaces of the database `database` (the clone). */
export async function readerSpoilerAudit(
  database: Database,
  bookSlug: string,
  chapters: readonly number[],
): Promise<ReaderSpoilerAudit> {
  const truncation = await truncationPlan(database);
  const residue = new Map<number, Record<string, number>>();
  let fixed: Awaited<ReturnType<typeof globalProbes>> | undefined;

  async function withArm<T>(chapter: number, arm: Arm, body: (context: ArmContext) => Promise<T>): Promise<T> {
    let result: { value: T } | undefined;
    try {
      await database.transaction(async (transaction) => {
        const tx = transaction as unknown as Database;
        if (arm === "truncated") {
          for (const table of truncation.triggerTables) await tx.execute(sql.raw(`alter table ${table} disable trigger user`));
          for (const statement of truncation.statements) await tx.execute(chapterSql(statement, chapter));
          residue.set(chapter, await truncationResidue(tx, truncation, chapter));
        }
        const scope = await resolveReaderScope(tx, bookSlug, chapter);
        if (!scope) throw new Error(`SPOILER_AUDIT_BOOK_UNAVAILABLE: ${bookSlug}`);
        if (scope.chapter !== chapter) throw new Error(`SPOILER_AUDIT_CHAPTER_BEYOND_READER_BOUNDARY: ${chapter}`);
        await projectArtifactSlugs(tx, scope.bookId);
        result = { value: await body({ tx, scope }) };
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    if (!result) throw new Error("SPOILER_AUDIT_ARM_DID_NOT_RUN");
    return result.value;
  }

  const plan: SpoilerDifferentialPlan<ArmContext, ReaderProbes> = {
    chapters,
    withArm,
    async probes({ tx, scope }) {
      fixed ??= await globalProbes(tx, scope);
      const topics = await getAllReaderTopics(tx, scope);
      return { ...fixed, topics: topics.map((topic) => ({ entityId: topic.entityId, name: topic.name })) };
    },
    project: (context, _chapter, probes, record) => projectReaderSurfaces(context, probes, record),
  };
  const probeCounts = () =>
    Object.fromEntries(Object.entries(fixed ?? {}).map(([name, list]) => [name, (list as unknown[]).length]));
  return { plan, truncation, residue, probeCounts };
}
