import type { APIRoute } from "astro";
import { createAuthClient, ensureAccountRow } from "@/lib/auth";

/**
 * Completes a magic link.
 *
 * PKCE returns a `code` on the query string, which is why the flow is server
 * readable at all — the implicit flow puts the session in a URL fragment that
 * never leaves the browser. Exchanging it writes the session cookies through
 * the request-scoped client.
 */
export const GET: APIRoute = async ({ url, cookies, request, redirect }) => {
  const code = url.searchParams.get("code");
  if (!code) return redirect("/sign-in?state=expired", 303);

  const client = createAuthClient(cookies, request);
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    console.error("auth_callback_failed", error?.message);
    return redirect("/sign-in?state=expired", 303);
  }

  await ensureAccountRow({ id: data.user.id, email: data.user.email ?? null });
  const next = url.searchParams.get("next");
  // Only same-site paths, so the callback cannot be used as an open redirect.
  const destination =
    next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return redirect(destination, 303);
};
