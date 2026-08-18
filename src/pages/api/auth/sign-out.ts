import type { APIRoute } from "astro";
import { authIsConfigured, createAuthClient } from "@/lib/auth";

export const POST: APIRoute = async ({ cookies, request, redirect }) => {
  if (authIsConfigured()) {
    const client = createAuthClient(cookies, request);
    await client.auth.signOut();
  }
  // The reader's chapter cookie is deliberately left alone: signing out ends
  // the session, it does not reset where someone is in the book.
  return redirect("/", 303);
};
