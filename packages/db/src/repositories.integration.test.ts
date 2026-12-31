import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { PoolClient } from "pg";
import { FinanceService } from "@finance/domain";
import { createFinanceRepository } from "./repositories.js";
import { createTestSchema, testDatabaseUrl } from "./test-database.js";
import { bindMigratedSpace } from "./test-space.js";

const october = ["2026-10-01", "2026-10-31"] as const;
const manual = { source: "manual" as const, reviewStatus: "confirmed" as const };
const actor = { actor: "integration-test", source: "manual" as const };

/** Runs both writes at once. Exactly one may persist, whichever arrives first. */
async function race<T>(works: Array<() => Promise<T>>, code?: string) {
  const results = await Promise.allSettled(works.map(work => work()));
  const winner = results.findIndex(result => result.status === "fulfilled");
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const failure = results.find(result => result.status === "rejected") as PromiseRejectedResult;
  if (code) assert.equal(failure.reason.code, code);
  return winner;
}

describe("PostgreSQL finance repository", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  let repository: ReturnType<typeof createFinanceRepository>;
  let service: FinanceService;
  let institutionId: string, salary: string, purchases: string;
  const query = (text: string, values?: unknown[]) => database.pool.query(text, values);
  const count = async (table: string) => (await query(`SELECT count(*)::int AS count FROM ${table}`)).rows[0].count as number;

  async function inTransaction(work: (client: PoolClient) => Promise<unknown>) {
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await work(client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  const checking = (openingBalanceMinor = 100000n) => service.createAccount({
    name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor, openingDate: "2026-01-01", institutionId: null,
  }, randomUUID());
  const card = (billingMode: "manual" | "automatic" = "manual") => service.createAccount({
    name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null,
    cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode },
  }, randomUUID());
  const income = (accountId: string, amountMinor: string, occurredOn = "2026-10-25") => service.createIncome({
    ...manual, occurredOn, description: "Salary", accountId, amountMinor, categoryId: salary,
  }, randomUUID());
  const buy = (cardAccountId: string, totalAmountMinor: string, occurredOn: string) => service.createCreditPurchase({
    ...manual, occurredOn, description: "Purchase", cardAccountId, totalAmountMinor, installmentCount: 1,
    allocations: [{ categoryId: purchases, amountMinor: totalAmountMinor }],
  }, randomUUID());

  before(async () => {
    database = await createTestSchema();
    repository = createFinanceRepository(database.db, await bindMigratedSpace(database.pool)); service = new FinanceService(repository);
    institutionId = await service.createInstitution({ name: "Broker" }, "institution");
    salary = await service.createCategory({ name: "Salary", type: "income", parentId: null }, "salary");
    purchases = await service.createCategory({ name: "Purchases", type: "expense", parentId: null }, "purchases");
  });
  after(() => database.close());

  test("concurrent refunds cannot exceed the original expense", async () => {
    const accountId = await checking(), originalId = randomUUID();
    await query("INSERT INTO transactions (id, kind, occurred_on, description, source) VALUES ($1, 'expense', '2026-02-01', 'Purchase', 'manual')", [originalId]);
    await query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, -100)", [originalId, accountId]);
    const refund = () => inTransaction(async client => {
      const id = randomUUID();
      await client.query("INSERT INTO transactions (id, kind, occurred_on, description, source, related_transaction_id) VALUES ($1, 'refund', '2026-02-02', 'Refund', 'manual', $2)", [id, originalId]);
      await client.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, 80)", [id, accountId]);
    });
    await race([refund, refund]);
    assert.equal(await service.accountBalance(accountId), 100000n - 100n + 80n);
  });

  test("concurrent payments cannot exceed the bill, and billing cycles cannot overlap", async () => {
    const accountId = await checking(), cardId = await card();
    const { statementId } = (await buy(cardId, "100", "2026-02-03")).value.items[0]!;
    const pay = () => inTransaction(async client => {
      const id = randomUUID();
      await client.query("INSERT INTO transactions (id, kind, occurred_on, description, source) VALUES ($1, 'transfer', '2026-02-28', 'Payment', 'manual')", [id]);
      await client.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, -80), ($1, $3, 80)", [id, accountId, cardId]);
      await client.query("INSERT INTO statement_payments (statement_id, transfer_transaction_id, amount_minor) VALUES ($1, $2, 80)", [statementId, id]);
    });
    await race([pay, pay]);
    assert.equal(await service.accountBalance(cardId), -20n);

    const cycle = (start: string, closing: string) => () => query("INSERT INTO card_statements (card_account_id, cycle_start_on, closing_on, due_on) VALUES ($1, $2, $3, $3::date + 8)", [cardId, start, closing]);
    await race([cycle("2026-04-20", "2026-05-15"), cycle("2026-04-25", "2026-05-20")]);
  });

  test("an idempotency key replays its stored result and refuses another payload", async () => {
    const claim = (amountMinor: string) => repository.transaction(async tx => {
      const claimed = await tx.idempotency.claim("integration-key", { amountMinor });
      if (!claimed.replayed) await tx.idempotency.complete("integration-key", { amountMinor: 12n });
      return claimed;
    });
    assert.equal((await claim("12")).replayed, false);
    assert.deepEqual(await claim("12"), { replayed: true, result: { amountMinor: 12n } });
    await assert.rejects(claim("13"), { code: "IDEMPOTENCY_CONFLICT" });
  });

  test("a client-supplied id replays with its key and never overwrites an existing record", async () => {
    const id = randomUUID();
    const account = { type: "checking" as const, currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: null };
    for (const [name, create] of [
      ["institution", (label: string, key: string) => service.createInstitution({ id, name: label }, key)],
      ["account", (label: string, key: string) => service.createAccount({ ...account, id, name: label }, key)],
      ["category", (label: string, key: string) => service.createCategory({ id, name: label, type: "income", parentId: null }, key)],
    ] as const) {
      assert.equal(await create("Original", `${name}-id`), id);
      assert.equal(await create("Original", `${name}-id`), id);
      await assert.rejects(create("Changed", `${name}-other-key`), { code: "CONFLICT" }, name);
    }
    const names = await repository.transaction(async tx => [await tx.institutions.get(id), await tx.accounts.get(id), await tx.categories.get(id)].map(row => row?.name));
    assert.deepEqual(names, ["Original", "Original", "Original"]);
  });

  test("only one concurrent opening balance correction applies, with its reason on record", async () => {
    const accountId = await checking(0n), values = ["-100", "-200"];
    const correct = (index: number) => service.correctOpeningBalance({ accountId, expectedOpeningBalanceMinor: "0", openingBalanceMinor: values[index]!, reason: "Correção concorrente" }, `opening-race-${index}`);
    const winner = await race([() => correct(0), () => correct(1)], "CONFLICT");
    assert.equal(await correct(winner), accountId);
    assert.equal(await service.accountBalance(accountId), BigInt(values[winner]!));
    const audit = await query("SELECT result FROM idempotency_claims WHERE key = $1", [`opening-race-${winner}`]);
    assert.match(JSON.stringify(audit.rows[0].result), /Correção concorrente/);
  });

  test("totals larger than one BIGINT column stay exact", async () => {
    const accountId = await checking(0n);
    await income(accountId, "9223372036854775807", "2026-08-25");
    await income(accountId, "1", "2026-08-25");
    assert.equal(await service.accountBalance(accountId), 9223372036854775808n);
    assert.equal((await service.listAccounts()).find(account => account.id === accountId)?.balanceMinor, 9223372036854775808n);
    assert.equal((await service.monthlyReport("2026-08-01", "2026-08-31")).BRL?.incomeMinor, "9223372036854775808");
  });

  test("concurrent schedulers close a due statement once and move no money", async () => {
    const cardAccountId = await card("automatic");
    const statement = await service.createStatement({ cardAccountId, cycleStartOn: "2026-09-21", closingOn: "2026-10-20", dueOn: "2026-10-28" });
    const entries = await count("account_entries");
    const runs = await Promise.all([1, 2].map(() => service.closeDueAutomaticStatements("2026-10-26T12:00:00.000Z")));
    assert.equal(runs.reduce((sum, result) => sum + result.closedCount, 0), 1);
    assert.equal((await service.statementDetail(statement.id)).status, "paid");
    assert.equal(await count("account_entries"), entries);
  });

  test("corrections add revisions while the recorded rows stay immutable", async () => {
    const accountId = await checking(), { value: { id } } = await income(accountId, "50000");
    await service.correctTransaction({ transactionId: id, reason: "Correct description", metadata: { description: "Salary corrected" }, allocations: [{ categoryId: salary, amountMinor: "50000" }] }, "revision-1", actor);
    const second = await service.correctTransaction({ transactionId: id, reason: "Add note", metadata: { notes: "Reviewed" } }, "revision-2", actor);
    assert.equal(second.value.revisionNumber, 2);
    const row = (await service.transactionHistory(...october)).find(transaction => transaction.id === id)!;
    assert.equal(row.description, "Salary corrected");
    assert.equal(row.notes, "Reviewed");
    assert.equal(row.revisions.length, 2);
    assert.equal(row.allocations[0]?.amountMinor, 50000n);
    await assert.rejects(query("UPDATE transactions SET description = 'mutated' WHERE id = $1", [id]));
    await assert.rejects(query("UPDATE category_allocations SET amount_minor = 1 WHERE transaction_id = $1", [id]));
  });

  test("a forecast becomes at most one expense and the database refuses invalid links", async () => {
    const accountId = await checking(), cardId = await card();
    const plan = (amountMinor: string) => service.createExpenseForecast({ accountId, expectedOn: "2026-10-30", amountMinor, categoryId: purchases, description: "Projected expense" }, randomUUID());
    const status = async (id: string) => (await service.listExpenseForecasts(...october, "BRL")).find(item => item.id === id)?.status;
    const forecast = (await plan("2000")).value.id;
    assert.equal(await status(forecast), "projected");
    assert.equal(await service.accountBalance(accountId), 100000n);
    const realize = () => service.realizeExpenseForecast(forecast, { ...manual, occurredOn: "2026-10-27", paymentMethod: "debit" }, randomUUID());
    await race([realize, realize]);
    assert.equal(await status(forecast), "realized");
    assert.equal(await service.accountBalance(accountId), 98000n);

    const other = (await plan("500")).value.id;
    const { rows: [{ realized_transaction_id: expenseId }] } = await query("SELECT realized_transaction_id FROM expense_forecasts WHERE id = $1", [forecast]);
    await assert.rejects(query("UPDATE expense_forecasts SET status = 'realized', realized_transaction_id = $1 WHERE id = $2", [expenseId, other]));
    await assert.rejects(query("INSERT INTO expense_forecasts (account_id, expected_on, amount_minor, description, currency) VALUES ($1, '2026-10-31', 100, 'Card forecast', 'BRL')", [cardId]));
    await assert.rejects(query("DELETE FROM expense_forecasts WHERE id = $1", [other]));
    await service.cancelExpenseForecast(other, randomUUID());
    assert.equal(await status(other), "cancelled");
  });

  test("concurrent reversals create a single compensation", async () => {
    const accountId = await checking(), { value: { id } } = await income(accountId, "100");
    const reverse = () => service.reverseTransaction({ transactionId: id, occurredOn: "2026-10-27", reason: "Duplicate" }, randomUUID(), actor);
    await race([reverse, reverse]);
    assert.equal(await service.accountBalance(accountId), 100000n);
    await assert.rejects(query("INSERT INTO transactions (kind, occurred_on, description, source, related_transaction_id) VALUES ('adjustment', '2026-10-27', 'Duplicate reversal', 'manual', $1)", [id]), { code: "23505" });
  });

  test("a paid purchase settles both accounts and counts for the account the card reports to", async () => {
    const accountId = await checking(), cardId = await card();
    const { statementId } = (await buy(cardId, "1000", "2026-10-25")).value.items[0]!;
    await service.closeStatement(statementId, randomUUID());
    await service.payStatement({ ...manual, occurredOn: "2026-10-28", description: "Payment", statementId, fromAccountId: accountId, amountMinor: "1000" }, randomUUID());
    assert.equal(await service.accountBalance(accountId), 99000n);
    assert.equal(await service.accountBalance(cardId), 0n);

    const spending = async () => (await service.spendingReport("2026-01-01", "2026-12-31", accountId)).paymentMethods;
    const { reportingAccountId, ...settings } = await service.cardSettings(cardId);
    assert.equal(reportingAccountId, null);
    assert.deepEqual(await spending(), []);
    await service.configureCard({ ...settings, reportingAccountId: accountId }, randomUUID());
    await service.configureCard(settings, randomUUID()); // Clients that do not know the field keep the link.
    assert.deepEqual(await spending(), [{ method: "credit", amountMinor: "1000" }]);
    await service.configureCard({ ...settings, reportingAccountId: null }, randomUUID());
    assert.deepEqual(await spending(), []);
  });

  test("history shows the latest date first and, within a day, the latest record first", async () => {
    const accountId = await checking(), ids = [randomUUID(), randomUUID(), randomUUID()];
    await inTransaction(async client => {
      await client.query(`INSERT INTO transactions (id, kind, occurred_on, description, source, created_at) VALUES
        ($1, 'income', '2027-06-01', 'Older', 'manual', '2027-06-01T10:00:00Z'),
        ($2, 'income', '2027-06-01', 'Newer', 'manual', '2027-06-01T12:00:00Z'),
        ($3, 'income', '2027-06-02', 'Later date', 'manual', '2027-06-01T09:00:00Z')`, ids);
      for (const id of ids) await client.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, 1)", [id, accountId]);
    });
    assert.deepEqual((await service.transactionHistory("2027-06-01", "2027-06-02")).map(item => item.id), [ids[2], ids[1], ids[0]]);
  });

  test("investment accounts validate opening classes and count a repeated contribution once", async () => {
    const insertOpening = (type: string, opening: unknown) => query(
      "INSERT INTO accounts (institution_id, name, type, currency, opening_date, opening_investments) VALUES ($1, 'Invalid scope', $2, 'BRL', '2027-01-01', $3::jsonb)",
      [institutionId, type, JSON.stringify(opening)],
    );
    for (const invalid of [{}, { bonds: "1" }, { stocks: "0" }, { stocks: 12 }, { stocks: ["1"] }, { stocks: "9223372036854775808" }]) {
      await assert.rejects(insertOpening("investment", invalid), { code: "23514" });
    }
    await assert.rejects(insertOpening("checking", { stocks: "1" }), { code: "23514" });

    const openingInvestments = { fixed_income: "9223372036854775807", stocks: "1234" };
    const create = () => service.createAccount({ name: "Corretora", institutionId, type: "investment", currency: "BRL", openingDate: "2027-01-01", openingBalanceMinor: 100n, openingInvestments }, "investment-account");
    const [brokerId, sameId] = await Promise.all([create(), create()]);
    assert.equal(brokerId, sameId);
    const bankId = await checking();
    const contribute = () => service.createTransfer({ fromAccountId: bankId, toAccountId: brokerId, amountMinor: "575", occurredOn: "2027-01-03", description: "Aporte", source: "hermes", reviewStatus: "confirmed" }, "investment-contribution");
    assert.deepEqual((await Promise.all([contribute(), contribute()])).map(result => result.replayed).sort(), [false, true]);
    const { consolidated } = (await service.monthlySummary("2027-01-01", "2027-01-31")).investments!;
    assert.equal(consolidated.cashMinor, "675");
    assert.equal(consolidated.contributionCount, 1);
    assert.equal(consolidated.contributionMinor, "575");
    assert.deepEqual(consolidated.openingByCategory, openingInvestments);
  });

  test("concurrent position records, corrections and reclassifications keep one version each", async () => {
    const accountId = await service.createAccount({ name: "Carteira", institutionId, type: "investment", currency: "BRL", openingDate: "2026-01-01",
      openingBalanceMinor: 100n, openingInvestments: { fixed_income: "1000", stocks: "1234" } }, "portfolio-account");
    const position = { accountId, referenceOn: "2026-01-31", cashMinor: "5", byCategory: { stocks: "0" } };
    const record = (input: Parameters<typeof service.recordInvestmentPosition>[0]) => () => service.recordInvestmentPosition(input, randomUUID(), "manual");
    await race([record(position), record(position)], "CONFLICT");
    const [original, opening] = await service.investmentPositionHistory(accountId);
    assert.equal(original!.byCategory.stocks, "0");
    assert.equal(opening!.source, "opening");

    const replacement = { ...position, replacesId: original!.id!, byCategory: { stocks: "500" } };
    await race([record(replacement), record(replacement)], "CONFLICT");
    const [latest] = await service.investmentPositionHistory(accountId);
    assert.equal(latest!.replacesId, original!.id);
    assert.equal(latest!.changeByCategory.stocks, "-734");
    assert.equal((await query("SELECT id FROM investment_positions WHERE account_id = $1", [accountId])).rowCount, 2);

    const move = () => service.reclassifyInvestmentPosition({ accountId, referenceOn: position.referenceOn, expectedPositionId: latest!.id!, category: "stocks",
      fromPurpose: "strategic", toPurpose: "reserve", amountMinor: "300" }, randomUUID(), "hermes");
    await race([move, move], "CONFLICT");
    const [classified] = await service.investmentPositionHistory(accountId);
    assert.equal(classified!.purpose?.reserveByCategory.stocks, "300");
    assert.equal(classified!.byCategory.stocks, "200");
    assert.equal(classified!.usesOpeningCash, false);

    const insertPosition = (id: string, byCategory: unknown) => query("INSERT INTO investment_positions (account_id, reference_on, cash_minor, by_category, source) VALUES ($1, '2026-02-28', 0, $2::jsonb, 'manual')", [id, JSON.stringify(byCategory)]);
    await assert.rejects(insertPosition(await checking(), {}), { code: "23503" });
    await assert.rejects(insertPosition(accountId, { stocks: "-1" }), { code: "23514" });
  });

  test("correcting the opening cash of a reserve changes wealth by the difference and keeps its goal", async () => {
    const openingInvestments = { fixed_income: "100000" };
    const accountId = await service.createAccount({ name: "Reserva", institutionId, type: "investment", currency: "BRL", openingDate: "2026-01-01",
      openingBalanceMinor: 100n, openingInvestments, openingReserveByCategory: openingInvestments }, "reserve-opening");
    const investments = async () => (await service.monthlySummary("2026-01-01", "2026-01-31")).investments!;
    const known = BigInt((await investments()).knownFinancialWealthMinor);
    await service.correctOpeningBalance({ accountId, expectedOpeningBalanceMinor: "100", openingBalanceMinor: "300", reason: "Correção do caixa" }, "correct-reserve-opening");
    assert.equal(BigInt((await investments()).knownFinancialWealthMinor), known + 200n);
    const [opening] = await service.investmentPositionHistory(accountId);
    assert.equal(opening!.usesOpeningCash, true);
    assert.equal(opening!.cashMinor, "300");
    assert.equal((await service.investmentLots(accountId)).reconciliation, undefined);
    await service.configureReserve({ version: null, goalMinor: null, goalMonths: 6, essentialCategoryIds: [] }, "months", "manual");
    assert.equal((await investments()).reserve.settings.goalMonths, 6);
    await assert.rejects(query("UPDATE reserve_settings SET goal_minor = 1"), { code: "23514" });
  });
});
