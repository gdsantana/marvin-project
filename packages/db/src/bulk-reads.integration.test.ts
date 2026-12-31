import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { FinanceService } from "@finance/domain";
import { createFinanceRepository } from "./repositories.js";
import type { FinanceScope } from "./scope.js";
import { applyMigrations, createTestSchema, testDatabaseUrl } from "./test-database.js";
import { bindMigratedSpace } from "./test-space.js";

const february = { from: "2026-02-01", to: "2026-02-28" }, march = { from: "2026-03-01", to: "2026-03-31" };
const category = (name: string) => ({ id: randomUUID(), name, type: "expense" as const, parentId: null, isArchived: false });

describe("bulk reads", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  let repository: ReturnType<typeof createFinanceRepository>;
  let service: FinanceService;
  let bank: string;
  let scope: FinanceScope;
  let queries = 0;

  before(async () => {
    database = await createTestSchema({ migrate: false });
    database.pool.on("connect", client => {
      const run = client.query.bind(client) as (...input: unknown[]) => unknown;
      Object.assign(client, { query: (...input: unknown[]) => { queries++; return run(...input); } });
    });
    await applyMigrations(database.pool);
    scope = await bindMigratedSpace(database.pool);
    repository = createFinanceRepository(database.db, scope); service = new FinanceService(repository);
    const account = { currency: "BRL", openingDate: "2026-01-01", institutionId: null };
    bank = await service.createAccount({ ...account, name: "Banco", type: "checking", openingBalanceMinor: 100000n }, "bulk-bank");
    const card = await service.createAccount({ ...account, name: "Cartão", type: "credit_card", openingBalanceMinor: 0n,
      cardSettings: { creditLimitMinor: 500000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "bulk-card");
    const food = await service.createCategory({ name: "Mercado", type: "expense", parentId: null }, "bulk-food");
    const home = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "bulk-home");
    const metadata = { source: "manual" as const, reviewStatus: "confirmed" as const };
    let sequence = 0;
    for (const [occurredOn, rows] of [["2026-02-10", 2], ["2026-03-10", 12]] as const) {
      for (let index = 0; index < rows; index++) {
        const key = `bulk-${sequence++}`;
        const expense = await service.createExpense({ ...metadata, occurredOn, accountId: bank, description: key, amountMinor: "300", paymentMethod: "pix",
          allocations: [{ categoryId: food, amountMinor: "300" }] }, key);
        await service.createCreditPurchase({ ...metadata, occurredOn, cardAccountId: card, description: `${key} cartão`, totalAmountMinor: "1000", installmentCount: 3,
          allocations: [{ categoryId: food, amountMinor: "1000" }] }, `${key}-card`);
        if (index === 0) await service.correctTransaction({ transactionId: expense.value.id, reason: "Categoria", metadata: { notes: "Revisada" }, allocations: [{ categoryId: home, amountMinor: "300" }] }, `${key}-fix`, { actor: "test", source: "manual" });
        if (index === 1) await service.reverseTransaction({ transactionId: expense.value.id, occurredOn, reason: "Duplicada" }, `${key}-undo`, { actor: "test", source: "manual" });
      }
    }
  });
  after(() => database.close());

  test("issue the same number of queries however many rows exist", async () => {
    const reads: Record<string, (period: typeof march) => Promise<unknown>> = {
      history: ({ from, to }) => service.transactionHistory(from, to),
      statements: period => service.statementDetails(period),
      overview: ({ from, to }) => service.financialOverview(from, to),
      workspace: period => service.workspaceReferences({ transactions: period, statements: period, forecasts: period }),
      dashboard: period => service.dashboardReport({ ...period, seriesFrom: "2026-01-01" }),
    };
    const counted = async (work: () => Promise<unknown>) => { const start = queries; await work(); return queries - start; };
    await reads.history!(february); // Opens the connection before counting.
    for (const [name, read] of Object.entries(reads)) {
      const small = await counted(() => read(february)), large = await counted(() => read(march));
      assert.ok(small > 0);
      assert.equal(large, small, name);
      assert.ok(large <= 20, `${name}: ${large} queries`);
    }
  });

  test("history carries current categories and reversals, and the recent list leaves reversed rows out", async () => {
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
  });

  test("bulk results equal the individual reads", async () => {
    const statements = await service.statementDetails({ from: "2026-01-01", to: "2026-12-31" });
    assert.ok(statements.length > 1);
    for (const statement of statements) assert.deepEqual(statement, await service.statementDetail(statement.id));
    const overview = await service.financialOverview(march.from, march.to);
    assert.deepEqual(overview.summary, await service.monthlySummary(march.from, march.to));
    assert.equal(overview.summary.expenseMinorByCurrency.BRL, String(11 * 300 + 12 * 1000));
    assert.equal(overview.accounts.find(row => row.id === bank)?.balanceMinor, await service.accountBalance(bank));
    assert.deepEqual(await service.financialOverview(march.from, march.to, { includeTransactions: true }),
      { ...overview, transactions: await service.transactionHistory(march.from, march.to) });
  });

  test("read-only transactions refuse writes", async () => {
    await assert.rejects(repository.transaction(tx => tx.categories.save(category("Bloqueada")), { readOnly: true }));
    assert.ok(!(await service.listCategories()).some(row => row.name === "Bloqueada"));
  });

  test("a failed read undoes the transaction and gives the only connection back in working order", async () => {
    const single = database.connect({ max: 1 });
    try {
      const lone = createFinanceRepository(single.db, scope);
      await assert.rejects(lone.transaction(tx => Promise.all([tx.accounts.list(), tx.accounts.get("invalid" as never), tx.categories.list()]), { readOnly: true }));
      assert.deepEqual(await lone.transaction(tx => Promise.all([tx.accounts.list(), tx.categories.list()])), [await lone.transaction(tx => tx.accounts.list()), await lone.transaction(tx => tx.categories.list())]);
      await assert.rejects(lone.transaction(async tx => { await tx.categories.save(category("Desfeita")); await tx.accounts.get("invalid" as never); }));
      assert.ok(!(await lone.transaction(tx => tx.categories.list())).some(row => row.name === "Desfeita"));
    } finally { await single.pool.end(); }
  });
});
