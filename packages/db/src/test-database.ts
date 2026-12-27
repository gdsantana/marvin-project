import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { Pool, type PoolConfig } from "pg";
import { createDatabase } from "./client.js";

/** Without this disposable database the integration tests are skipped. See scripts/test-postgres.sh. */
export const testDatabaseUrl = process.env.DATABASE_URL_TEST;

export async function applyMigrations(target: Pick<Pool, "query">, select: (file: string) => boolean = () => true) {
  const folder = new URL("../migrations/", import.meta.url);
  for (const file of (await readdir(folder)).filter(name => name.endsWith(".sql") && select(name)).sort()) {
    const statements = (await readFile(new URL(file, folder), "utf8")).split("--> statement-breakpoint").map(part => part.trim()).filter(Boolean);
    for (const statement of statements) await target.query(statement);
  }
}

/** Each caller gets its own schema, so tests never share rows and always start from the real migrations. */
export async function createTestSchema({ migrate = true } = {}) {
  const admin = new Pool({ connectionString: testDatabaseUrl });
  const schema = `marvin_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const connect = (config: PoolConfig = {}) => createDatabase(testDatabaseUrl!, { ...config, options: `-c search_path=${schema}` });
  const { db, pool } = connect();
  const close = async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  };
  if (migrate) {
    try { await applyMigrations(pool); }
    catch (error) { await close(); throw error; }
  }
  return { db, pool, schema, connect, close };
}
