import { sql } from "drizzle-orm";
import { pathToFileURL } from "node:url";
import { addBaseCategories } from "./base-categories.js";
import { createDatabase, type Database } from "./client.js";

export async function bootstrapCategories(db: Database) {
  return db.transaction(async tx => {
    // Serialize catalog writes because category names have no unique constraint.
    await tx.execute(sql`LOCK TABLE categories IN SHARE ROW EXCLUSIVE MODE`);
    const { rows: spaces } = await tx.execute<{ id: string }>(sql`SELECT id FROM financial_spaces ORDER BY created_at, id`);
    let inserted = 0;
    for (const space of spaces) inserted += await addBaseCategories(tx, space.id);
    return inserted;
  });
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error("missing DATABASE_URL");
  const { db, pool } = createDatabase(url);
  try {
    const inserted = await bootstrapCategories(db);
    console.log(`Categorias básicas: ${inserted} criadas.`);
  } finally { await pool.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => {
  console.error("Falha ao cadastrar categorias básicas. Verifique DATABASE_URL, conexão, permissões e migrations. Nenhuma alteração parcial foi mantida.");
  process.exitCode = 1;
});
