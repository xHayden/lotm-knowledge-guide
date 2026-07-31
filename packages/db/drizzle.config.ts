import { defineConfig } from "drizzle-kit";
import runtimeDefaults from "../../config/runtime-defaults.json" with {
  type: "json",
};

const databaseUrl =
  process.env.DATABASE_URL ??
  runtimeDefaults.databaseUrl;

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url: databaseUrl,
  },
  migrations: {
    prefix: "supabase",
    table: "__drizzle_migrations",
    schema: "drizzle",
  },
  strict: true,
  verbose: true,
});
