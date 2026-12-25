import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Pool } from "pg";
import { FinanceService } from "@finance/domain";
import { createDatabase } from "./client.js";
import { createFinanceRepository } from "./repositories.js";

const url = process.env.DATABASE_URL_TEST;

test("bulk reads issue the same number of queries however many rows exist, and keep their totals", { skip: !url }, async () => {
  const admin = new Pool({ connectionString: url });
  const schema = `bulk_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const { db, pool } = createDatabase(url!, { options: `-c search_path=${schema}` });
  let queries = 0;
  pool.on("connect", client => {
    const run = client.query.bind(client) as (...input: unknown[]) => unknown;
    Object.assign(client, { query: (...input: unknown[]) => { queries++; return run(...input); } });
  });
  try {
    const dir = fileURLToPath(new URL("../migrations", import.meta.url));
    for (const file of (await readdir(dir)).filter(name => name.endsWith(".sql")).sort()) {
      for (const statement of (await readFile(`${dir}/${file}`, "utf8")).split("--> statement-breakpoint").map(value => value.trim()).filter(Boolean)) await pool.query(statement);
    }
    const repository = createFinanceRepository(db), service = new FinanceService(repository);
    const account = { currency: "BRL", openingDate: "2026-01-01", institutionId: null };
    const bank = await service.createAccount({ ...account, name: "Banco", type: "checking", openingBalanceMinor: 100000n }, "bulk-bank");
    const card = await service.createAccount({ ...account, name: "Cartão", type: "credit_card", openingBalanceMinor: 0n,
      cardSettings: { creditLimitMinor: 500000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "bulk-card");
    const food = await service.createCategory({ name: "Mercado", type: "expense", parentId: null }, "bulk-food");
    const home = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "bulk-home");
    const metadata = { source: "manual" as const, reviewStatus: "confirmed" as const };
    let sequence = 0;
    const month = async (occurredOn: string, rows: number) => {
      for (let index = 0; index < rows; index++) {
        const key = `bulk-${sequence++}`;
        const expense = await service.createExpense({ ...metadata, occurredOn, accountId: bank, description: key, amountMinor: "300", paymentMethod: "pix",
          allocations: [{ categoryId: food, amountMinor: "300" }] }, key);
        await service.createCreditPurchase({ ...metadata, occurredOn, cardAccountId: card, description: `${key} cartão`, totalAmountMinor: "1000", installmentCount: 3,
          allocations: [{ categoryId: food, amountMinor: "1000" }] }, `${key}-card`);
        if (index === 0) await service.correctTransaction({ transactionId: expense.value.id, reason: "Categoria", metadata: { notes: "Revisada" }, allocations: [{ categoryId: home, amountMinor: "300" }] }, `${key}-fix`, { actor: "test", source: "manual" });
        if (index === 1) await service.reverseTransaction({ transactionId: expense.value.id, occurredOn, reason: "Duplicada" }, `${key}-undo`, { actor: "test", source: "manual" });
      }
    };
    await month("2026-02-10", 2);
    await month("2026-03-10", 12);

    const counted = async <T>(work: () => Promise<T>) => { const before = queries; const value = await work(); return { value, queries: queries - before }; };
    const february = { from: "2026-02-01", to: "2026-02-28" }, march = { from: "2026-03-01", to: "2026-03-31" };
    const reads: Record<string, (period: typeof march) => Promise<unknown>> = {
      history: ({ from, to }) => service.transactionHistory(from, to),
      statements: period => service.statementDetails(period),
      overview: ({ from, to }) => service.financialOverview(from, to),
      workspace: period => service.workspaceReferences({ transactions: period, statements: period, forecasts: period }),
      dashboard: period => service.dashboardReport({ ...period, seriesFrom: "2026-01-01" }),
    };
    await reads.history!(february); // Opens the connection before counting.
    for (const [name, read] of Object.entries(reads)) {
      const small = await counted(() => read(february)), large = await counted(() => read(march));
      assert.ok(small.queries > 0);
      assert.equal(large.queries, small.queries, name);
      assert.ok(large.queries <= 20, `${name}: ${large.queries} queries`);
    }

    const history = await service.transactionHistory(march.from, march.to);
    assert.equal(history.length, 25);
    assert.deepEqual(history.find(row => row.description === "bulk-2")?.allocations.map(row => [row.categoryName, row.amountMinor]), [["Casa", -300n]]);
    const reversed = history.find(row => row.description === "bulk-3")!;
    assert.equal(reversed.canReverse, false);
    assert.equal(history.find(row => row.reversalOfTransactionId === reversed.id)?.kind, "adjustment");
    assert.deepEqual(await service.transactionsById([reversed.id]), [reversed]);
    const recent = await service.workspaceReferences({ transactions: { latest: 30 }, statements: march, forecasts: march });
    assert.equal(recent.transactions.length, 26);
    assert.ok(recent.transactions.every(row => !row.reversalOfTransactionId && !row.reversedByTransactionIds.length));

    for (const statement of await service.statementDetails({ from: "2026-01-01", to: "2026-12-31" })) assert.deepEqual(statement, await service.statementDetail(statement.id));
    const overview = await service.financialOverview(march.from, march.to);
    assert.deepEqual(overview.summary, await service.monthlySummary(march.from, march.to));
    assert.equal(overview.summary.expenseMinorByCurrency.BRL, String(11 * 300 + 12 * 1000));
    assert.equal(overview.accounts.find(row => row.id === bank)?.balanceMinor, await service.accountBalance(bank));

    await assert.rejects(repository.transaction(tx => tx.categories.save({ id: randomUUID(), name: "Bloqueada", type: "expense", parentId: null, isArchived: false }), { readOnly: true }));
    assert.ok(!(await service.listCategories()).some(row => row.name === "Bloqueada"));

    const complete = await service.financialOverview(march.from, march.to, { includeTransactions: true });
    assert.deepEqual(complete, { ...overview, transactions: history });

    // Reads sent together fail together, and the connection goes back to the pool in working order.
    const single = createDatabase(url!, { options: `-c search_path=${schema}`, max: 1 });
    try {
      const lone = createFinanceRepository(single.db);
      await assert.rejects(lone.transaction(tx => Promise.all([tx.accounts.list(), tx.accounts.get("invalid" as never), tx.categories.list()]), { readOnly: true }));
      assert.deepEqual(await lone.transaction(tx => Promise.all([tx.accounts.list(), tx.categories.list()])), [await lone.transaction(tx => tx.accounts.list()), await lone.transaction(tx => tx.categories.list())]);
      await assert.rejects(lone.transaction(async tx => { await tx.categories.save({ id: randomUUID(), name: "Desfeita", type: "expense", parentId: null, isArchived: false }); await tx.accounts.get("invalid" as never); }));
      assert.ok(!(await lone.transaction(tx => tx.categories.list())).some(row => row.name === "Desfeita"));
    } finally { await single.pool.end(); }
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
