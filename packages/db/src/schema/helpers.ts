import { timestamp } from "drizzle-orm/pg-core";

/**
 * The one definition of the shared timestamp columns. Both the knowledge and
 * reader schemas stamp rows the same way; two hand-rolled copies had already
 * begun to drift in spirit (one file had no updatedAt helper at all).
 */
export const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();
