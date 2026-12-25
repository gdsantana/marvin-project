import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema/index.js";

export type Database = NodePgDatabase<typeof schema>;

export function createDatabase(connectionString: string, config: Omit<PoolConfig, "connectionString"> = {}) {
  // Independent reads of one transaction go to the server together instead of one round trip each.
  const pool = new Pool({ pipeline: true, ...config, connectionString });
  return { db: drizzle(pool, { schema }), pool };
}
