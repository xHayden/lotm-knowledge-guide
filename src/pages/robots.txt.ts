import type { APIRoute } from "astro";

/**
 * Crawlers may index everything a fresh visitor can see; only the diagnostics
 * view and the reader-gated API are off limits. Served as a route (not a
 * static file) so the sitemap URL follows SITE_URL.
 */
export const GET: APIRoute = ({ site, url }) => {
  const origin = site ?? url.origin;
  const body = [
    "User-agent: *",
    "Disallow: /api/",
    "Disallow: /maintenance",
    "",
    `Sitemap: ${new URL("/sitemap.xml", origin)}`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
