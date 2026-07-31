import {
  activeClaimSql,
  books,
  createDatabase,
  entityNames,
  readerNameMatchBoost,
} from "@lotm/db";
import { and, asc, eq, lte } from "drizzle-orm";
import type { IngestionConfig } from "../config";
import runtimeDefaults from "../../../../config/runtime-defaults.json" with {
  type: "json",
};

const comparedHeaders = [
  "cache-control",
  "content-type",
  "location",
  "x-robots-tag",
] as const;

async function responseShape(
  baseUrl: string,
  route: string,
  cookie: string,
) {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: { cookie },
    redirect: "manual",
  });
  return {
    status: response.status,
    headers: Object.fromEntries(
      comparedHeaders.map((header) => [
        header,
        response.headers.get(header),
      ]),
    ),
    body: await response.text(),
  };
}

function searchResponseShape(status: number, body: string) {
  return {
    status,
    entityHrefs: [
      ...body.matchAll(
        /<a class="search-result" href="(\/entity\/[^"]+)"/gu,
      ),
    ]
      .map((match) => match[1])
      .filter((href): href is string => Boolean(href))
      .sort(),
    empty: body.includes('class="empty-state"'),
  };
}

export async function auditFutureRouteNoninterference(
  config: IngestionConfig,
  options: {
    chapter: number;
    baseUrl?: string;
    limit?: number;
  },
) {
  const baseUrl = new URL(
    options.baseUrl ?? runtimeDefaults.appUrl,
  ).origin;
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    const [book] = await db
      .select({
        id: books.id,
        publishedThroughChapter: books.publishedThroughChapter,
      })
      .from(books)
      .where(eq(books.slug, config.BOOK_SLUG))
      .limit(1);
    if (!book) throw new Error("BOUNDARY_AUDIT_BOOK_NOT_FOUND");
    if (book.publishedThroughChapter <= options.chapter) {
      throw new Error("BOUNDARY_AUDIT_PRIVATE_FUTURE_UNAVAILABLE");
    }
    const futureCatalog = await db
      .select({
        slug: entityNames.slug,
        name: entityNames.displayName,
      })
      .from(entityNames)
      .where(
        and(
          eq(entityNames.bookId, book.id),
          eq(entityNames.publicationState, "published"),
          eq(entityNames.visibleFromChapter, options.chapter + 1),
          activeClaimSql("entity_name", entityNames.id),
        ),
      )
      .orderBy(asc(entityNames.id));
    const knownDesignationRows = await db
      .selectDistinct({
        name: entityNames.displayName,
      })
      .from(entityNames)
      .where(
        and(
          eq(entityNames.bookId, book.id),
          eq(entityNames.publicationState, "published"),
          lte(entityNames.visibleFromChapter, options.chapter),
          activeClaimSql("entity_name", entityNames.id),
        ),
      );
    const knownDesignations = knownDesignationRows.map(
      (row) => row.name,
    );
    const futureNames = futureCatalog.slice(0, limit);
    if (futureCatalog.length === 0) {
      throw new Error("BOUNDARY_AUDIT_FUTURE_ROUTES_UNAVAILABLE");
    }

    const progressResponse = await fetch(`${baseUrl}/api/progress`, {
      method: "POST",
      body: new URLSearchParams({
        chapter: String(options.chapter),
        returnTo: "/",
      }),
      headers: { origin: baseUrl },
      redirect: "manual",
    });
    if (progressResponse.status !== 303) {
      throw new Error("BOUNDARY_AUDIT_PROGRESS_FAILED");
    }
    const cookie = progressResponse.headers
      .get("set-cookie")
      ?.split(";")[0];
    if (!cookie) throw new Error("BOUNDARY_AUDIT_COOKIE_MISSING");

    const futureHrefs = futureCatalog.map(
      (name) => `href="/entity/${name.slug}"`,
    );
    const failures: Array<{
      candidate: number;
      surface: string;
      futureStatus?: number;
      unknownStatus?: number;
    }> = [];
    const homeResponse = await fetch(`${baseUrl}/`, {
      headers: { cookie },
    });
    const home = await homeResponse.text();
    if (
      homeResponse.status !== 200 ||
      futureHrefs.some((href) => home.includes(href))
    ) {
      failures.push({
        candidate: 0,
        surface: "home",
        futureStatus: homeResponse.status,
      });
    }
    for (const [index, name] of futureNames.entries()) {
      const [futureShape, unknownShape, futureGraph, unknownGraph] =
        await Promise.all([
        responseShape(baseUrl, `/entity/${name.slug}`, cookie),
        responseShape(
          baseUrl,
          `/entity/unknown-boundary-audit-${options.chapter}-${index}`,
          cookie,
        ),
        responseShape(baseUrl, `/graph/${name.slug}`, cookie),
        responseShape(
          baseUrl,
          `/graph/unknown-boundary-audit-${options.chapter}-${index}`,
          cookie,
        ),
      ]);
      if (JSON.stringify(futureShape) !== JSON.stringify(unknownShape)) {
        failures.push({
          candidate: index + 1,
          surface: "entity",
          futureStatus: futureShape.status,
          unknownStatus: unknownShape.status,
        });
      }
      if (JSON.stringify(futureGraph) !== JSON.stringify(unknownGraph)) {
        failures.push({
          candidate: index + 1,
          surface: "graph",
          futureStatus: futureGraph.status,
          unknownStatus: unknownGraph.status,
        });
      }
      const searchResponse = await fetch(
        `${baseUrl}/search?q=${encodeURIComponent(name.name)}`,
        { headers: { cookie } },
      );
      const unknownSearchResponse = await fetch(
        `${baseUrl}/search?q=${encodeURIComponent(
          `Boundary Audit Unknown ${options.chapter} ${index}`,
        )}`,
        { headers: { cookie } },
      );
      const [search, unknownSearch] = await Promise.all([
        searchResponse.text(),
        unknownSearchResponse.text(),
      ]);
      if (
        searchResponse.status !== 200 ||
        futureHrefs.some((href) => search.includes(href)) ||
        (readerNameMatchBoost(name.name, knownDesignations) === 0 &&
          JSON.stringify(
            searchResponseShape(searchResponse.status, search),
          ) !==
            JSON.stringify(
              searchResponseShape(
                unknownSearchResponse.status,
                unknownSearch,
              ),
            ))
      ) {
        failures.push({
          candidate: index + 1,
          surface: "search",
          futureStatus: searchResponse.status,
        });
      }
    }
    return {
      chapter: options.chapter,
      nextPrivateChapter: options.chapter + 1,
      candidatesChecked: futureNames.length,
      futureCatalogRoutes: futureCatalog.length,
      surfacesChecked: 1 + futureNames.length * 3,
      failures,
    };
  } finally {
    await connection.end();
  }
}
