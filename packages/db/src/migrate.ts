import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDatabase } from "./client";
import { adminEmails, books } from "./schema";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const { db, connection } = createDatabase();

try {
  await migrate(db, { migrationsFolder });

  await db
    .insert(books)
    .values({
      slug: runtimeDefaults.bookSlug,
      title: runtimeDefaults.bookTitle,
      author: runtimeDefaults.bookAuthor,
      language: runtimeDefaults.bookLanguage,
      edition: runtimeDefaults.bookEdition,
      expectedChapters: runtimeDefaults.expectedChapters,
    })
    .onConflictDoNothing({ target: books.slug });

  // Administrators are an operational fact, not seed data: `db:reset` wipes and
  // re-runs seeds, and the reviewer of reported mistakes must survive that.
  // Idempotent, so re-running migrations never disturbs an existing row.
  const administrators = (process.env.ADMIN_EMAILS ?? "lotm@hayden.gg")
    .split(",")
    .map((email) => email.trim().toLocaleLowerCase())
    .filter(Boolean);
  if (administrators.length > 0) {
    await db
      .insert(adminEmails)
      .values(administrators.map((email) => ({ email })))
      .onConflictDoNothing({ target: adminEmails.email });
  }

  process.stdout.write(
    `Database migrations applied. Administrators: ${administrators.join(", ") || "none"}.\n`,
  );
} finally {
  await connection.end();
}
