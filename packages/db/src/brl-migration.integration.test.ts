import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { applyMigrations, createTestSchema, testDatabaseUrl } from "./test-database.js";

test("BRL migration rejects existing foreign-currency accounts without changing data", { skip: !testDatabaseUrl }, async () => {
  const { pool, schema, close } = await createTestSchema({ migrate: false });
  try {
    await applyMigrations(pool, file => /^000[01]_/.test(file));
    const accountId = randomUUID();
    await pool.query("INSERT INTO accounts (id, name, type, currency, opening_date) VALUES ($1, 'Legacy EUR', 'checking', 'EUR', '2026-01-01')", [accountId]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assert.rejects(applyMigrations(client, file => file === "0002_brl_only.sql"), /BRL migration blocked/);
      await client.query("ROLLBACK");
    } finally { client.release(); }

    assert.equal((await pool.query("SELECT currency FROM accounts WHERE id = $1", [accountId])).rows[0]?.currency, "EUR");
    const { rows: constraints } = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'accounts_currency_brl' AND connamespace = $1::regnamespace", [schema]);
    assert.equal(constraints.length, 0);
  } finally {
    await close();
  }
});
