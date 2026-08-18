import type { APIRoute } from "astro";
import { z } from "zod";
import { isAdmin, reportCorrection, reviewCorrection } from "@/lib/corrections";
import { readerScope } from "@/lib/database";

const reportSchema = z.object({
  body: z.string().trim().min(4).max(2_000),
  artifactSlug: z.string().trim().max(200).optional(),
  entityId: z.uuid().optional(),
});

const reviewSchema = z.object({
  id: z.uuid(),
  status: z.enum(["accepted", "declined"]),
  resolution: z.string().trim().max(2_000).optional(),
});

/**
 * Report a mistake, or review one.
 *
 * Reporting requires an account so a report has someone behind it. Reviewing
 * requires an administrator. Neither writes to the corpus — a report queues for
 * a human, and reviewing records what that human decided.
 */
export const POST: APIRoute = async ({ request, locals, redirect, url }) => {
  const account = locals.account;
  if (!account) return json({ error: "Sign in to report a mistake." }, 401);

  const form = await request.formData();
  const wantsJson =
    request.headers.get("accept")?.includes("application/json") ?? false;
  const back = String(form.get("returnTo") ?? "/");
  const returnTo = back.startsWith("/") && !back.startsWith("//") ? back : "/";

  // A review is an administrator action and is checked before anything else.
  if (form.get("intent") === "review") {
    if (!(await isAdmin(account))) {
      return json({ error: "Not found." }, 404);
    }
    const parsed = reviewSchema.safeParse({
      id: form.get("id"),
      status: form.get("status"),
      resolution: String(form.get("resolution") ?? "").trim() || undefined,
    });
    if (!parsed.success) return json({ error: "Invalid review." }, 400);
    await reviewCorrection({
      id: parsed.data.id,
      status: parsed.data.status,
      resolution: parsed.data.resolution ?? null,
    });
    return wantsJson
      ? json({ state: "reviewed" }, 200)
      : redirect(returnTo, 303);
  }

  const parsed = reportSchema.safeParse({
    body: form.get("body"),
    artifactSlug: String(form.get("artifactSlug") ?? "") || undefined,
    entityId: String(form.get("entityId") ?? "") || undefined,
  });
  if (!parsed.success) {
    return wantsJson
      ? json({ error: "Describe the mistake in a few words." }, 400)
      : redirect(`${returnTo}?reported=invalid`, 303);
  }

  const scope = await readerScope(locals.reader.chapter);
  await reportCorrection({
    accountId: account.id,
    bookSlug: scope.bookSlug,
    artifactSlug: parsed.data.artifactSlug ?? null,
    entityId: parsed.data.entityId ?? null,
    chapter: scope.chapter,
    body: parsed.data.body,
  });

  return wantsJson
    ? json({ state: "reported" }, 201)
    : redirect(`${returnTo}?reported=1`, 303);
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
