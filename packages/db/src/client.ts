import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import runtimeDefaults from "../../../config/runtime-defaults.json" with {
  type: "json",
};

export function createDatabase(
  databaseUrl = process.env.DATABASE_URL,
  options: {
    maxConnections?: number;
    idleTimeoutSeconds?: number;
    maxLifetimeSeconds?: number | null;
    /** Called whenever one of the pool's connections closes, for any reason. */
    onClose?: (connectionId: number) => void;
  } = {},
) {
  const connection = postgres(databaseUrl ?? runtimeDefaults.databaseUrl, {
    prepare: false,
    max: options.maxConnections ?? 10,
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    max_lifetime:
      options.maxLifetimeSeconds === undefined
        ? 30 * 60
        : options.maxLifetimeSeconds,
    onclose: options.onClose,
  });

  return {
    connection,
    db: drizzle(connection, { schema }),
  };
}

export type Database = ReturnType<typeof createDatabase>["db"];
