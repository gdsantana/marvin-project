import { sql } from "drizzle-orm";
import type { Database } from "./client.js";

export const baseCategories = [
  ["expense", ["Alimentação", "Mercado", "Transporte", "Lazer", "Esporte", "Saúde", "Moradia", "Educação", "Compras", "Serviços", "Ajuste de fatura"]],
  ["income", ["Salário", "Rendimentos", "Outras receitas"]],
] as const;

/** Adds the missing root categories to one space, which must be readable by the current transaction. */
export async function addBaseCategories(tx: Database, spaceId: string) {
  let inserted = 0;
  for (const [type, names] of baseCategories) {
    for (const name of names) {
      const result = await tx.execute(sql`
        INSERT INTO categories (space_id, name, type)
        SELECT ${spaceId}::uuid, ${name}, ${type}
        WHERE NOT EXISTS (
          SELECT 1 FROM categories
          WHERE space_id = ${spaceId}::uuid AND lower(trim(name)) = lower(${name}) AND type = ${type} AND parent_id IS NULL
        ) RETURNING id
      `);
      inserted += result.rowCount ?? 0;
    }
  }
  return inserted;
}
