import type { APIRoute } from "astro";
import { readerEntityPath } from "@lotm/db";

/**
 * Articles moved from the site root into the `/e/` namespace. Root-level names
 * were served here long enough to be shared and bookmarked, so `/klein-moretti`
 * forwards to `/e/klein-moretti` rather than dying. Query parameters — the
 * pinned `?chapter=` view — travel along.
 *
 * Permanent, and never confirms existence: an unknown name forwards too, and
 * the article page applies the reader's chapter gate and 404s exactly as it
 * would have.
 */
export const GET: APIRoute = ({ params, url, redirect }) => {
  const slug = params.slug ?? "";
  if (!slug) return redirect("/", 308);
  return redirect(`${readerEntityPath(slug)}${url.search}`, 308);
};
