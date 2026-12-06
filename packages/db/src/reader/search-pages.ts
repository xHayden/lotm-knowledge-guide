import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "../client";
import { isDescriptorDesignation } from "../designations";
import {
  artifactSlugs,
  entities,
  entityNames,
  entitySnapshots,
} from "../schema";
import type { ReaderEntityPage, ReaderTopic } from "./contracts";
import { activeClaimSql } from "./eligibility";
import { visibleEntityKindSql } from "./entity-kinds";
import { presentReaderTopics, resolveReaderIdentityIndex } from "./identity";
import type { ReaderScope } from "./scope";

const PUBLISHED = "published" as const;

/** What a search result shows of an article. */
export interface ReaderSearchPage {
  topic: ReaderTopic;
  summary: string | null;
  /** The heading and every reader-visible alias, for the name-match boost. */
  names: string[];
  /** The article's first evidence line; read only when `summary` is empty. */
  evidence: string | null;
}

export function readerSearchPage(page: ReaderEntityPage): ReaderSearchPage {
  return {
    topic: page.topic,
    summary: page.summary,
    names: [page.topic.name, ...page.aliases.map((alias) => alias.name)],
    evidence:
      page.observations[0]?.text ??
      page.structuredDetails[0]?.text ??
      page.relationships[0]?.text ??
      page.contextualMentions[0]?.text ??
      null,
  };
}

export type RankedRow = {
  pageKey: string;
  /** 1 or 2: the row's place in its page's ORDER BY. */
  position: number;
  value: string;
  /** The row's whole ORDER BY key, as text, to detect a tie. */
  rankKey: string;
};

/**
 * The first row's value per page, as `getEntityPage`'s ORDER BY returns it;
 * a page with no row is absent. `tiedFirstRow` when the first two rows share the
 * whole ORDER BY key: which of the tied rows comes first is the database's
 * choice (and more may tie than the two read), so such a page is read through
 * `getEntityPage` itself.
 */
export const tiedFirstRow: unique symbol = Symbol("tied first row");

export function firstPerPage(rows: readonly RankedRow[]) {
  const byPage = new Map<string, RankedRow[]>();
  for (const row of rows) {
    const list = byPage.get(row.pageKey) ?? [];
    list[row.position - 1] = row;
    byPage.set(row.pageKey, list);
  }
  const first = new Map<string, string | typeof tiedFirstRow>();
  for (const [pageKey, list] of byPage) {
    const [top, next] = list;
    first.set(
      pageKey,
      next && next.rankKey === top!.rankKey ? tiedFirstRow : top!.value,
    );
  }
  return first;
}

/**
 * The name row `resolveReaderPageSourceName` picks for `slug` among `rows`:
 * a row whose published URL is the slug before one whose internal slug is,
 * then the lowest name ID (uuid order is the order of its lowercase
 * hexadecimal text).
 */
export function pickReaderSourceName<
  Row extends { slug: string; artifactSlug: string | null; nameId: string },
>(rows: readonly Row[], slug: string): Row | undefined {
  let best: { row: Row; rank: number } | undefined;
  for (const row of rows) {
    const rank = row.artifactSlug === slug ? 0 : row.slug === slug ? 1 : -1;
    if (rank < 0) continue;
    if (
      !best ||
      rank < best.rank ||
      (rank === best.rank && row.nameId < best.row.nameId)
    ) {
      best = { row, rank };
    }
  }
  return best?.row;
}

const snapshotOrder = sql`${entitySnapshots.visibleFromChapter} desc, ${entitySnapshots.createdAt} desc`;

function uuidArray(values: readonly string[]) {
  return sql`array[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::uuid[]`;
}

/**
 * `readerSearchPage(await getEntityPage(db, scope, slug))` for every slug, in
 * a fixed number of statements instead of `getEntityPage`'s ~30 per page.
 * Each value repeats the statement `getEntityPage` reads it with, batched
 * over the pages: the slug's name row, the identity component, the heading
 * row and its presentation, the latest snapshot and the aliases. A page
 * without a summary (its search line is its first fact, relation or mention)
 * or whose latest snapshots tie on the ORDER BY is read with `loadPage`,
 * which is `getEntityPage`. (Run f, Chapter 8: every page with an own fact
 * has a summary, and the 226 of 418 pages read through `loadPage` have only
 * relations, mentions or nothing.) A change to how `getEntityPage` reads any
 * of these values must be made here too; the database test in
 * `search-pages.property.test.ts` compares the two paths.
 */
export async function loadReaderSearchPages(
  db: Database,
  scope: ReaderScope,
  slugs: readonly string[],
  loadPage: (slug: string) => Promise<ReaderEntityPage | null>,
): Promise<Map<string, ReaderSearchPage | null>> {
  const pages = new Map<string, ReaderSearchPage | null>();
  const distinct = [...new Set(slugs)];
  if (distinct.length === 0) return pages;

  // getEntityPage → resolveReaderPageSourceName, for every slug at once.
  const nameRows = await db
    .select({
      entityId: entityNames.entityId,
      slug: entityNames.slug,
      name: entityNames.displayName,
      firstKnownChapter: entityNames.visibleFromChapter,
      kind: visibleEntityKindSql(scope),
      nameId: entityNames.id,
      artifactSlug: artifactSlugs.slug,
    })
    .from(entityNames)
    .innerJoin(entities, eq(entities.id, entityNames.entityId))
    .leftJoin(artifactSlugs, eq(artifactSlugs.entityNameId, entityNames.id))
    .where(
      and(
        eq(entityNames.bookId, scope.bookId),
        or(
          inArray(artifactSlugs.slug, distinct),
          inArray(entityNames.slug, distinct),
        ),
        eq(entityNames.publicationState, PUBLISHED),
        lte(entityNames.visibleFromChapter, scope.chapter),
        activeClaimSql("entity_name", entityNames.id),
      ),
    );
  const resolved = new Map<string, (typeof nameRows)[number]>();
  for (const slug of distinct) {
    const row = pickReaderSourceName(nameRows, slug);
    if (row) resolved.set(slug, row);
    else pages.set(slug, null);
  }
  if (resolved.size === 0) return pages;

  const identity = await resolveReaderIdentityIndex(db, scope, [
    ...resolved.values(),
  ]);
  const batch: Array<{
    slug: string;
    canonicalNameId: string;
    members: readonly string[];
  }> = [];
  for (const [slug, row] of resolved) {
    const resolution = identity.resolve(row.entityId);
    if (!resolution.canonicalName) pages.set(slug, null);
    else {
      batch.push({
        slug,
        canonicalNameId: resolution.canonicalName.id,
        members: resolution.memberEntityIds,
      });
    }
  }
  if (batch.length === 0) return pages;

  const allMembers = [...new Set(batch.flatMap(({ members }) => members))];
  const [topicRows, snapshotRows, aliasRows] = await Promise.all([
    db
      .select({
        entityId: entityNames.entityId,
        slug: entityNames.slug,
        name: entityNames.displayName,
        firstKnownChapter: entityNames.visibleFromChapter,
        kind: visibleEntityKindSql(scope),
        nameId: entityNames.id,
      })
      .from(entityNames)
      .innerJoin(entities, eq(entities.id, entityNames.entityId))
      .where(
        and(
          inArray(entityNames.id, [
            ...new Set(batch.map((page) => page.canonicalNameId)),
          ]),
          eq(entityNames.publicationState, PUBLISHED),
          lte(entityNames.visibleFromChapter, scope.chapter),
          activeClaimSql("entity_name", entityNames.id),
        ),
      ),
    // Each page's first two snapshots in getEntityPage's order (chapter
    // desc, created_at desc), with that whole key as text to detect a tie.
    db
      .execute<RankedRow>(
        sql`
          select
            search_page.page_key as "pageKey",
            first_row.position::integer as position,
            first_row.value,
            first_row.rank_key as "rankKey"
          from (values ${sql.join(
            batch.map(
              ({ slug, members }) => sql`(${slug}::text, ${uuidArray(members)})`,
            ),
            sql`, `,
          )}) as search_page(page_key, member_ids)
          cross join lateral (
            select
              ${entitySnapshots.summary} as value,
              ${entitySnapshots.visibleFromChapter}::text || ' ' || ${entitySnapshots.createdAt}::text as rank_key,
              row_number() over (order by ${snapshotOrder}) as position
            from ${entitySnapshots}
            where ${entitySnapshots.entityId} = any(search_page.member_ids)
              and ${entitySnapshots.publicationState} = ${PUBLISHED}
              and ${entitySnapshots.visibleFromChapter} <= ${scope.chapter}
              and ${activeClaimSql("snapshot", entitySnapshots.id)}
            order by ${snapshotOrder}
            limit 2
          ) as first_row
        `,
      )
      .then((rows) => Array.from(rows)),
    db
      .select({
        entityId: entityNames.entityId,
        name: entityNames.displayName,
        kind: entityNames.nameKind,
      })
      .from(entityNames)
      .where(
        and(
          inArray(entityNames.entityId, allMembers),
          eq(entityNames.publicationState, PUBLISHED),
          lte(entityNames.visibleFromChapter, scope.chapter),
          activeClaimSql("entity_name", entityNames.id),
        ),
      )
      // getEntityPage's alias order (the name boost reads only the set).
      .orderBy(asc(entityNames.visibleFromChapter), asc(entityNames.createdAt)),
  ]);

  const topicByNameId = new Map(topicRows.map((row) => [row.nameId, row]));
  const displayed = await presentReaderTopics(
    db,
    scope,
    [...topicByNameId.values()].map(({ nameId: _nameId, ...topic }) => ({
      ...topic,
      sourceName: topic.name,
    })),
  );
  const summaries = firstPerPage(snapshotRows);

  const fallback: string[] = [];
  for (const { slug, canonicalNameId, members } of batch) {
    const topicRow = topicByNameId.get(canonicalNameId);
    const topic = topicRow
      ? displayed.bySourceEntityId.get(topicRow.entityId)
      : undefined;
    if (!topic) {
      pages.set(slug, null);
      continue;
    }
    const summary = summaries.get(slug);
    // Search reads the evidence line only when the summary is empty.
    if (!summary || summary === tiedFirstRow) {
      fallback.push(slug);
      continue;
    }
    const memberSet = new Set(members);
    pages.set(slug, {
      topic,
      summary,
      names: [
        topic.name,
        ...aliasRows
          .filter(
            (alias) =>
              memberSet.has(alias.entityId) &&
              !isDescriptorDesignation(alias.name, alias.kind),
          )
          .map((alias) => alias.name),
      ],
      evidence: null,
    });
  }
  await Promise.all(
    fallback.map(async (slug) => {
      const page = await loadPage(slug);
      pages.set(slug, page ? readerSearchPage(page) : null);
    }),
  );
  return pages;
}
