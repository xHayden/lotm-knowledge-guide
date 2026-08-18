import { defineMiddleware } from "astro:middleware";
import {
  decodeReaderState,
  encodeReaderState,
  readerCookieName,
} from "./lib/reader-state";
import { readerCookieOptions } from "./lib/reader-cookie";
import { isReaderCorpusReady } from "./lib/database";
import { resolveAccount } from "./lib/auth";
import { resolveReaderChapter } from "./lib/reader-progress";

const cookieSecret = import.meta.env.COOKIE_SECRET;
if (!cookieSecret) throw new Error("COOKIE_SECRET_REQUIRED");

/**
 * Reader-scoped responses must never be cached, but static build output is
 * content-addressed and reader-independent. `/api/*` is deliberately excluded:
 * image bytes are gated by the reader's chapter.
 */
function isImmutableAsset(pathname: string) {
  if (pathname.startsWith("/api/")) return false;
  return (
    pathname.startsWith("/_astro/") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/@fs/") ||
    /\.(woff2?|ttf|otf|eot|css|js|mjs|map|svg|ico|png|webp)$/.test(pathname)
  );
}

export const onRequest = defineMiddleware(async (context, next) => {
  const existing = context.cookies.get(readerCookieName)?.value;
  const reader = decodeReaderState(existing, cookieSecret);

  // Resolving the account verifies the token with the auth server, so it is
  // skipped entirely when no Supabase cookie is present — which is every
  // request from a signed-out reader and every crawler.
  const account = /(?:^|;\s*)sb-[^=]*=/u.test(
    context.request.headers.get("cookie") ?? "",
  )
    ? await resolveAccount(context.cookies, context.request)
    : null;
  context.locals.account = account;
  context.locals.reader = account
    ? {
        ...reader,
        chapter: await resolveReaderChapter({
          account,
          cookieChapter: reader.chapter,
        }),
      }
    : reader;

  if (!existing || reader.isFirstVisit) {
    context.cookies.set(
      readerCookieName,
      encodeReaderState(1, cookieSecret),
      readerCookieOptions(import.meta.env.PROD),
    );
  }

  // A sign-in code that landed on the home page instead of the callback.
  //
  // Supabase rewrites `emailRedirectTo` to `site_url` whenever the requested
  // callback is not in its exact-match allow-list, so the magic link arrives at
  // `/` carrying `?code=`. Forwarding it completes the sign-in instead of
  // showing the reader a home page and losing the code. Same-origin only, which
  // is the case this recovers; a link opened on a different origin cannot work
  // regardless, because the PKCE verifier cookie is not readable there.
  const strayAuthCode =
    context.url.pathname === "/" && context.url.searchParams.get("code");
  if (strayAuthCode) {
    const callback = new URL("/auth/callback", context.url.origin);
    callback.searchParams.set("code", strayAuthCode);
    const next = context.url.searchParams.get("next");
    if (next) callback.searchParams.set("next", next);
    return context.redirect(callback.toString(), 303);
  }

  // Until one chapter has cleared the article audit there is nothing a reader
  // may see, and every reader page would throw. Send them to the local status
  // view instead of a 500 — the brief puts ingestion detail there, and this
  // resolves itself the moment the reader boundary advances.
  if (
    !isImmutableAsset(context.url.pathname) &&
    !context.url.pathname.startsWith("/api/") &&
    context.url.pathname !== "/maintenance" &&
    // Crawler plumbing must answer as text even while the corpus is empty;
    // redirecting robots.txt to an HTML page reads as a broken site.
    context.url.pathname !== "/robots.txt" &&
    context.url.pathname !== "/sitemap.xml" &&
    !(await isReaderCorpusReady())
  ) {
    return context.redirect("/maintenance", 307);
  }

  const response = await next();

  // Build assets — fonts, styles, scripts — carry no reader-specific data, so
  // they are cached normally. Applying `no-store` to everything forced the
  // whole webfont set to be re-fetched on every navigation.
  if (isImmutableAsset(context.url.pathname)) {
    response.headers.set("Cache-Control", "public, max-age=31536000, immutable");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  }

  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Vary", "Cookie");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "same-origin");

  // Reader pages are indexable: a crawler carries no cookie, so it sees the
  // Chapter 1 view and can never surface spoilers. Only the diagnostics view
  // and the reader-gated API stay out of search engines.
  if (
    context.url.pathname.startsWith("/api/") ||
    context.url.pathname === "/maintenance"
  ) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }

  // The support page embeds Ko-fi's donation panel in an iframe. The frame's
  // own subresources load inside its document, so only frame-src widens, and
  // only on that page.
  const isSupportPage = context.url.pathname === "/support";
  response.headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "connect-src 'self'",
      "form-action 'self'",
      isSupportPage ? "frame-src https://ko-fi.com" : "frame-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
    ].join("; "),
  );
  return response;
});
