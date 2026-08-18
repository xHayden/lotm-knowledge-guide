import { desc, eq, sql } from "drizzle-orm";
import { adminEmails, corrections } from "@lotm/db";
import { db } from "./database";
import type { Account } from "./auth";

/**
 * Reported mistakes.
 *
 * A report is a submission, never an edit. Nothing here writes to the corpus:
 * published claims are immutable and their only removal path is adjudication,
 * so a reader's report queues for a human to act on through the pipeline's own
 * mechanisms. Reviewing changes the report's status and nothing else.
 */

export type CorrectionStatus = "open" | "accepted" | "declined";

export async function isAdmin(account: Account | null) {
  if (!account?.email) return false;
  const [row] = await db
    .select({ email: adminEmails.email })
    .from(adminEmails)
    .where(eq(adminEmails.email, account.email.toLocaleLowerCase()))
    .limit(1);
  return Boolean(row);
}

export async function reportCorrection(input: {
  accountId: string;
  bookSlug: string;
  artifactSlug: string | null;
  entityId: string | null;
  chapter: number;
  body: string;
}) {
  const [row] = await db
    .insert(corrections)
    .values({
      accountId: input.accountId,
      bookSlug: input.bookSlug,
      artifactSlug: input.artifactSlug,
      entityId: input.entityId,
      chapter: input.chapter,
      body: input.body.trim(),
    })
    .returning({ id: corrections.id });
  if (!row) throw new Error("CORRECTION_CREATE_FAILED");
  return row.id;
}

/** Everything reported, newest first. Reviewer-only; the caller gates it. */
export async function listCorrections(limit = 200) {
  return db
    .select()
    .from(corrections)
    .orderBy(desc(corrections.createdAt))
    .limit(limit);
}

/** What a reader has reported themselves. */
export async function listOwnCorrections(accountId: string, limit = 50) {
  return db
    .select()
    .from(corrections)
    .where(eq(corrections.accountId, accountId))
    .orderBy(desc(corrections.createdAt))
    .limit(limit);
}

export async function reviewCorrection(input: {
  id: string;
  status: Exclude<CorrectionStatus, "open">;
  resolution: string | null;
}) {
  await db
    .update(corrections)
    .set({
      status: input.status,
      resolution: input.resolution,
      updatedAt: new Date(),
    })
    .where(eq(corrections.id, input.id));
}

export async function correctionCounts() {
  const rows = await db
    .select({
      status: corrections.status,
      count: sql<number>`count(*)::int`,
    })
    .from(corrections)
    .groupBy(corrections.status);
  return new Map(rows.map((row) => [row.status, Number(row.count)]));
}
