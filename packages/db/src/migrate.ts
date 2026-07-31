import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDatabase } from "./client";
import { books } from "./schema";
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

  process.stdout.write("Database migrations applied.\n");
} finally {
  await connection.end();
}
