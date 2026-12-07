import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Database } from "../client";
import { isDescriptorDesignation } from "../designations";
import { entityNames, entitySnapshots } from "../schema";
import type { ReaderEntityPage, ReaderTopic } from "./contracts";
import { activeClaimSql } from "./eligibility";
import {
  presentReaderPageHeads,
  resolveReaderPageIdentities,
  type ReaderPageIdentity,
} from "./page-heads";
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

/**
 * `READER_SEARCH_CONNECTION_LINE` (default on): a page's structured
 * connections are among its evidence lines. A page whose only record is a
 * structured detail another topic owns (an incoming connection) otherwise
 * has no line, and search drops a page with neither a summary nor a line,
 * although the index lists it and its article shows that connection (as its
 * lead under `READER_CONNECTION_RECORD`). `0` restores the former lines.
 */
export function readerSearchConnectionLineEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.READER_SEARCH_CONNECTION_LINE !== "0";
}

export function readerSearchPage(
  page: ReaderEntityPage,
  options: { connectionLine?: boolean } = {},
): ReaderSearchPage {
  const connectionLine =
    options.connectionLine ?? readerSearchConnectionLineEnabled();
  return {
    topic: page.topic,
    summary: page.summary,
    names: [page.topic.name, ...page.aliases.map((alias) => alias.name)],
    // Own facts, then typed connections, then Context, each first in the
    // order the article lists it: only rows the page itself shows at this
    // chapter. Typed connections precede Context as in the article's lead
    // under READER_CONNECTION_RECORD.
    evidence:
      page.observations[0]?.text ??
      page.structuredDetails[0]?.text ??
      page.relationships[0]?.text ??
      (connectionLine ? page.structuredConnections[0]?.text : undefined) ??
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

export { pickReaderSourceName } from "./page-heads";

const snapshotOrder = sql`${entitySnapshots.visibleFromChapter} desc, ${entitySnapshots.createdAt} desc`;

function uuidArray(values: readonly string[]) {
  return sql`array[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::uuid[]`;
}

/**
 * `readerSearchPage(await getEntityPage(db, scope, slug))` for every slug, in
 * a fixed number of statements instead of `getEntityPage`'s ~30 per page.
 * The slug's name row, the identity component, the heading row and its
 * presentation come from `getEntityPage`'s own head steps (`page-heads.ts`),
 * called with every slug. The latest snapshot and the aliases repeat the
 * statements `getEntityPage` reads them with, batched over the pages. A page
 * without a summary (its search line is its first fact, relation,
 * connection or mention: `readerSearchPage`) or whose latest snapshots tie
 * on the ORDER BY is read with `loadPage`,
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

  // getEntityPage's slug, identity and heading steps, shared with it.
  const identities = await resolveReaderPageIdentities(db, scope, distinct);
  const batch: Array<{
    slug: string;
    members: readonly string[];
    identity: ReaderPageIdentity;
  }> = [];
  for (const [slug, identity] of identities) {
    if (!identity) pages.set(slug, null);
    else {
      batch.push({ slug, members: identity.memberEntityIds, identity });
    }
  }
  if (batch.length === 0) return pages;

  const allMembers = [...new Set(batch.flatMap(({ members }) => members))];
  const [heads, snapshotRows, aliasRows] = await Promise.all([
    presentReaderPageHeads(
      db,
      scope,
      batch.map(({ identity }) => identity),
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

  const summaries = firstPerPage(snapshotRows);

  const fallback: string[] = [];
  for (const { slug, members } of batch) {
    const topic = heads.get(slug)?.topic;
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
