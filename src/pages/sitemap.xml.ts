import { getAllReaderTopics } from "@lotm/db";
import type { APIRoute } from "astro";
import { db, tryReaderScope } from "@/lib/database";

const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/**
 * A crawler carries no reader cookie, so it browses at the Chapter 1 boundary.
 * The sitemap lists exactly that view: every article a brand-new reader can
 * open, plus the stable site pages. Listing later-chapter slugs would only
 * advertise URLs that 404 for the crawler — and leak topic names as spoilers.
 */
export const GET: APIRoute = async ({ locals, site, url }) => {
  const origin = site ?? url.origin;
  const scope = await tryReaderScope(locals.reader.chapter);
  const topics = scope ? await getAllReaderTopics(db, scope) : [];

  const paths = [
    "/",
    "/images",
    "/progress",
    "/support",
    ...topics.map((topic) => `/entity/${topic.slug}`),
  ];

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...paths.map(
      (path) =>
        `  <url><loc>${escapeXml(new URL(path, origin).toString())}</loc></url>`,
    ),
    "</urlset>",
    "",
  ].join("\n");

  return new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
};
