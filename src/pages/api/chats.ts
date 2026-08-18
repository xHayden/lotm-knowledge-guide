import type { APIRoute } from "astro";
import { z } from "zod";
import { createChat } from "@/lib/chats";
import { readerScope } from "@/lib/database";
import { askIsConfigured } from "@/lib/ask";

const newChatSchema = z.object({
  question: z.string().trim().min(1).max(500),
});

/**
 * Opens a conversation and returns where it lives.
 *
 * The opening question is stored here rather than passed through the redirect,
 * so it never appears in a URL, in history, or in a referer header — and the
 * chat's own page can produce the answer from storage, which is what makes a
 * refresh mid-answer resume instead of losing the question.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  if (!askIsConfigured()) {
    return json({ error: "Asking is unavailable on this deployment." }, 503);
  }
  if (!locals.account) {
    return json({ error: "Sign in to save conversations." }, 401);
  }

  const parsed = newChatSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return json({ error: "Ask a question of 500 characters or fewer." }, 400);
  }

  const scope = await readerScope(locals.reader.chapter);
  const id = await createChat({
    accountId: locals.account.id,
    bookId: scope.bookId,
    question: parsed.data.question,
    chapter: scope.chapter,
  });
  return json({ id, href: `/chat/${id}` }, 201);
};

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie",
    },
  });
}
