import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapCategories } from "./bootstrap-categories.js";
import { bindMigratedSpace } from "./test-space.js";
import { applyMigrations, createTestSchema, testDatabaseUrl } from "./test-database.js";

test("category bootstrap preserves existing data and supports concurrent replays atomically", { skip: !testDatabaseUrl }, async () => {
  const { db, pool, close } = await createTestSchema();
  try {
    await bindMigratedSpace(pool);
    await applyMigrations(pool, file => file === "0004_statement_adjustment_category.sql");
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM categories WHERE name = 'Ajuste de fatura' AND type = 'expense' AND parent_id IS NULL")).rows[0].count, 1);
    await pool.query("INSERT INTO institutions (name) VALUES ('Banco existente')");
    await pool.query("INSERT INTO categories (name, type, is_archived) VALUES (' salário ', 'income', true), ('Personalizada', 'expense', false), ('Salário', 'expense', false)");
    const before = (await pool.query("SELECT * FROM categories ORDER BY id")).rows;
    const results = await Promise.all([bootstrapCategories(db), bootstrapCategories(db)]);
    assert.equal(results.reduce((sum, n) => sum + n, 0), 12);
    assert.equal(await bootstrapCategories(db), 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM categories")).rows[0].count, 16);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM institutions")).rows[0].count, 1);
    for (const row of before) assert.deepEqual((await pool.query("SELECT * FROM categories WHERE id = $1", [row.id])).rows[0], row);

    await pool.query("DELETE FROM categories WHERE name IN ('Alimentação', 'Mercado')");
    await pool.query("ALTER TABLE categories ADD CONSTRAINT reject_market CHECK (name <> 'Mercado')");
    await assert.rejects(bootstrapCategories(db));
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM categories WHERE name = 'Alimentação'")).rows[0].count, 0);
  } finally {
    await close();
  }
});
