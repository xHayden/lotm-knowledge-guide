import type { APIRoute } from "astro";
import { legacyReaderSlugBase, readerEntityPath } from "@lotm/db";

/**
 * Articles moved from `/entity/<slug>` to `/e/<slug>`.
 *
 * Two kinds of link arrive here: one carrying a slug that still resolves (the
 * repository accepts the internal slug as well as the public one), and one
 * carrying a legacy hashed slug from a corpus that has since been rebuilt,
 * where the UUID fragment no longer matches anything. Stripping the fragment
 * recovers the name, which is the part that was always stable.
 *
 * Permanent, because the old path is not coming back. The redirect never
 * confirms the article exists — an unknown slug lands on `/<slug>`, which
 * applies the reader's chapter gate and 404s exactly as it would have.
 */
export const GET: APIRoute = ({ params, redirect }) => {
  const slug = params.slug ?? "";
  if (!slug) return redirect("/", 308);
  const base = legacyReaderSlugBase(slug);
  return redirect(readerEntityPath(base || slug), 308);
};
