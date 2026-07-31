import type { APIRoute } from "astro";
import { suggestReaderTopics } from "@lotm/db";
import { db, readerScope } from "@/lib/database";

/**
 * Typeahead for the header search field.
 *
 * Uses the name-prefix lookup rather than the full search: the main search
 * runs through `websearch_to_tsquery`, which only matches whole words, so a
 * partial word would return nothing while typing. Chapter gating is enforced
 * in the repository, so a partial spelling can never surface a later name.
 */
export const GET: APIRoute = async ({ url, locals }) => {
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  if (query.length === 0) {
    return json({ results: [] });
  }

  const scope = await readerScope(locals.reader.chapter);
  const results = await suggestReaderTopics(db, scope, query, 8);

  return json({
    results: results.map((result) => ({
      name: result.name,
      slug: result.slug,
      chapter: result.firstKnownChapter,
    })),
  });
};

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // Reader-scoped: same privacy rules as every other reader response.
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie",
    },
  });
}
