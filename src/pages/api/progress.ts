import type { APIRoute } from "astro";
import { readerScope } from "@/lib/database";
import { writeReaderChapter } from "@/lib/reader-progress";

export const POST: APIRoute = async ({ request, cookies, locals }) => {
  const form = await request.formData();
  const requested = Number.parseInt(String(form.get("chapter") ?? ""), 10);
  if (!Number.isSafeInteger(requested) || requested < 1) {
    return new Response("Chapter must be a positive whole number.", {
      status: 400,
    });
  }
  const scope = await readerScope(requested);
  const secret = import.meta.env.COOKIE_SECRET;
  if (!secret) return new Response("Reader configuration is unavailable.", { status: 503 });
  // A deliberate change writes through to the account when there is one, so it
  // follows the reader to their other devices.
  await writeReaderChapter({
    account: locals.account,
    chapter: scope.chapter,
    cookies,
    secret,
    production: import.meta.env.PROD,
  });
  const rawReturn = String(form.get("returnTo") ?? "/");
  const returnTo =
    rawReturn.startsWith("/") && !rawReturn.startsWith("//")
      ? rawReturn
      : "/";
  return new Response(null, {
    status: 303,
    headers: { Location: returnTo },
  });
};
