import type { APIRoute } from "astro";
import { authIsConfigured, createAuthClient } from "@/lib/auth";

/**
 * Sends a magic link.
 *
 * One endpoint, two callers. The sign-in dialog submits by `fetch` and wants
 * JSON so it can swap state without leaving the page; the `/sign-in` page posts
 * the form natively and wants a redirect. Content negotiation keeps that as one
 * code path rather than two endpoints that can drift.
 *
 * Every outcome reports the same thing whether or not the address has an
 * account. The response must not become a way to test who is registered.
 */
export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  const form = await request.formData();
  const wantsJson =
    request.headers.get("accept")?.includes("application/json") ?? false;
  const answer = (state: string, status = 200, error?: string) =>
    wantsJson
      ? new Response(JSON.stringify(error ? { state, error } : { state }), {
          status,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private, no-store, max-age=0",
          },
        })
      : redirect(`/sign-in?state=${state}`, 303);

  if (!authIsConfigured()) {
    return answer(
      "unavailable",
      503,
      "Sign-in is unavailable on this deployment.",
    );
  }

  const email = String(form.get("email") ?? "").trim().slice(0, 320);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email)) {
    return answer(
      "invalid",
      400,
      "Enter an email address in the form name@example.com.",
    );
  }

  const client = createAuthClient(cookies, request);
  const { error } = await client.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: new URL("/auth/callback", url.origin).href },
  });
  if (error) console.error("auth_sign_in_failed", error.message);
  return answer("sent");
};
