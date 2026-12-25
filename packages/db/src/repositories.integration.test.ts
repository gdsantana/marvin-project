import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { FinanceService } from "@finance/domain";
import { createDatabase } from "./client.js";
import { createFinanceRepository } from "./repositories.js";
import { bindMigratedSpace } from "./test-space.js";

const databaseUrl = process.env.DATABASE_URL_TEST;

test("PostgreSQL constraints and domain ports persist financial operations, forecasts and revisions", { skip: !databaseUrl }, async () => {
  const admin = new Pool({ connectionString: databaseUrl });
  const schemaName = `marvin_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schemaName}"`);
  const { db, pool } = createDatabase(databaseUrl!, { options: `-c search_path=${schemaName}` });

  try {
    const migrationsDirectory = fileURLToPath(new URL("../migrations", import.meta.url));
    const migrationFiles = (await readdir(migrationsDirectory)).filter((file) => file.endsWith(".sql")).sort();
    for (const file of migrationFiles) {
      const migration = await readFile(`${migrationsDirectory}/${file}`, "utf8");
      for (const statement of migration.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) await pool.query(statement);
    }
    const scope = await bindMigratedSpace(pool);

    const institutionId = randomUUID();
    const checkingId = randomUUID();
    const cardId = randomUUID();
    await pool.query("INSERT INTO institutions (id, name) VALUES ($1, 'Test bank')", [institutionId]);
    await pool.query("INSERT INTO accounts (id, institution_id, name, type, currency, opening_date) VALUES ($1, $3, 'Checking', 'checking', 'BRL', '2026-01-01'), ($2, $3, 'Card', 'credit_card', 'BRL', '2026-01-01')", [checkingId, cardId, institutionId]);
    await pool.query("INSERT INTO credit_card_settings (account_id, closing_day, due_day, billing_timezone) VALUES ($1, 20, 28, 'America/Sao_Paulo')", [cardId]);

    const originalId = randomUUID();
    await pool.query("INSERT INTO transactions (id, kind, occurred_on, description, source) VALUES ($1, 'expense', '2026-02-01', 'Purchase', 'manual')", [originalId]);
    await pool.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, -100)", [originalId, checkingId]);
    const refundAttempts = await Promise.allSettled([1, 2].map(async () => {
      const refundId = randomUUID();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO transactions (id, kind, occurred_on, description, source, related_transaction_id) VALUES ($1, 'refund', '2026-02-02', 'Refund', 'manual', $2)", [refundId, originalId]);
        await client.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, 80)", [refundId, checkingId]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }));
    assert.equal(refundAttempts.filter((result) => result.status === "fulfilled").length, 1);

    const statementId = randomUUID();
    const chargeId = randomUUID();
    await pool.query("INSERT INTO transactions (id, kind, occurred_on, description, source, payment_method) VALUES ($1, 'expense', '2026-02-03', 'Card purchase', 'manual', 'credit')", [chargeId]);
    await pool.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, -100)", [chargeId, cardId]);
    await pool.query("INSERT INTO card_statements (id, card_account_id, cycle_start_on, closing_on, due_on) VALUES ($1, $2, '2026-01-21', '2026-02-20', '2026-02-28')", [statementId, cardId]);
    const planId = randomUUID();
    const planClient = await pool.connect();
    try {
      await planClient.query("BEGIN");
      await planClient.query("INSERT INTO installment_plans (id, purchase_transaction_id, total_amount_minor, installment_count) VALUES ($1, $2, 100, 1)", [planId, chargeId]);
      await planClient.query("INSERT INTO card_statement_items (statement_id, source_transaction_id, installment_plan_id, installment_number, item_type, amount_minor, description) VALUES ($1, $2, $3, 1, 'purchase', 100, 'Card purchase')", [statementId, chargeId, planId]);
      await planClient.query("COMMIT");
    } catch (error) {
      await planClient.query("ROLLBACK");
      throw error;
    } finally { planClient.release(); }

    const paymentAttempts = await Promise.allSettled([1, 2].map(async () => {
      const transferId = randomUUID();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO transactions (id, kind, occurred_on, description, source) VALUES ($1, 'transfer', '2026-02-28', 'Payment', 'manual')", [transferId]);
        await client.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, -80), ($1, $3, 80)", [transferId, checkingId, cardId]);
        await client.query("INSERT INTO statement_payments (statement_id, transfer_transaction_id, amount_minor) VALUES ($1, $2, 80)", [statementId, transferId]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    }));
    assert.equal(paymentAttempts.filter((result) => result.status === "fulfilled").length, 1);

    const overlap = await Promise.allSettled([
      ["2026-02-20", "2026-03-15"], ["2026-02-25", "2026-03-20"],
    ].map(async ([cycleStart, closing]) => {
      await pool.query("INSERT INTO card_statements (card_account_id, cycle_start_on, closing_on, due_on) VALUES ($1, $2, $3, $3::date + 8)", [cardId, cycleStart, closing]);
    }));
    assert.equal(overlap.filter((result) => result.status === "fulfilled").length, 1);

    const repository = createFinanceRepository(db, scope);
    const first = await repository.transaction(async (tx) => {
      const claim = await tx.idempotency.claim("integration-key", { amountMinor: "12" });
      await tx.idempotency.complete("integration-key", { amountMinor: 12n });
      return claim;
    });
    assert.equal(first.replayed, false);
    const replay = await repository.transaction((tx) => tx.idempotency.claim("integration-key", { amountMinor: "12" }));
    assert.deepEqual(replay, { replayed: true, result: { amountMinor: 12n } });
    await assert.rejects(repository.transaction((tx) => tx.idempotency.claim("integration-key", { amountMinor: "13" })), { code: "IDEMPOTENCY_CONFLICT" });

    const service = new FinanceService(repository);
    const fixedInstitutionId = randomUUID();
    const fixedAccountId = randomUUID();
    const fixedCategoryId = randomUUID();
    const createdInstitution = await service.createInstitution({ id: fixedInstitutionId, name: "Insert only bank" }, "insert-only-institution");
    assert.equal(await service.createInstitution({ id: fixedInstitutionId, name: "Insert only bank" }, "insert-only-institution"), createdInstitution);
    await assert.rejects(service.createInstitution({ id: fixedInstitutionId, name: "Changed bank" }, "new-institution-key"), { code: "CONFLICT" });
    assert.equal(await repository.transaction(async tx => (await tx.institutions.get(fixedInstitutionId))?.name), "Insert only bank");
    const createdAccount = await service.createAccount({ id: fixedAccountId, name: "Insert only account", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: fixedInstitutionId }, "insert-only-account");
    assert.equal(await service.createAccount({ id: fixedAccountId, name: "Insert only account", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: fixedInstitutionId }, "insert-only-account"), createdAccount);
    await assert.rejects(service.createAccount({ id: fixedAccountId, name: "Changed account", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: null }, "new-account-key"), { code: "CONFLICT" });
    const corrections = await Promise.allSettled(["-100", "-200"].map((openingBalanceMinor, index) => service.correctOpeningBalance({ accountId: createdAccount, expectedOpeningBalanceMinor: "0", openingBalanceMinor, reason: "Correção concorrente" }, `opening-race-${index}`)));
    assert.equal(corrections.filter(result => result.status === "fulfilled").length, 1);
    const rejectedCorrection = corrections.find(result => result.status === "rejected") as PromiseRejectedResult;
    assert.equal(rejectedCorrection.reason.code, "CONFLICT");
    const winner = corrections[0].status === "fulfilled" ? 0 : 1;
    const correctionInput = { accountId: createdAccount, expectedOpeningBalanceMinor: "0", openingBalanceMinor: winner === 0 ? "-100" : "-200", reason: "Correção concorrente" };
    assert.equal(await service.correctOpeningBalance(correctionInput, `opening-race-${winner}`), createdAccount);
    const audit = await pool.query("SELECT result FROM idempotency_claims WHERE key = $1", [`opening-race-${winner}`]);
    assert.match(JSON.stringify(audit.rows[0].result), /Correção concorrente/);
    const createdCategory = await service.createCategory({ id: fixedCategoryId, name: "Insert only category", type: "income", parentId: null }, "insert-only-category");
    assert.equal(await service.createCategory({ id: fixedCategoryId, name: "Insert only category", type: "income", parentId: null }, "insert-only-category"), createdCategory);
    await assert.rejects(service.createCategory({ id: fixedCategoryId, name: "Changed category", type: "expense", parentId: null }, "new-category-key"), { code: "CONFLICT" });
    const cashAccount = await service.createAccount({ name: "Service checking", type: "checking", currency: "BRL", openingBalanceMinor: 50000n, openingDate: "2026-10-01", institutionId: null }, "service-account-checking");
    const serviceCard = await service.createAccount({
      name: "Service card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: null,
      cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" },
    }, "service-account-card");
    const automaticCard = await service.createAccount({
      name: "Automatic card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: null,
      cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "automatic" },
    }, "service-automatic-card");
    const incomeCategory = await service.createCategory({ name: "Salary", type: "income", parentId: null }, "service-category-income");
    const expenseCategory = await service.createCategory({ name: "Purchase", type: "expense", parentId: null }, "service-category-expense");
    const aggregateAccount = await service.createAccount({ name: "Aggregate", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-10-01", institutionId: null }, "aggregate-account");
    await service.createIncome({ occurredOn: "2026-10-25", description: "Maximum row", source: "manual", reviewStatus: "confirmed", accountId: aggregateAccount, amountMinor: "9223372036854775807", categoryId: incomeCategory }, "aggregate-income-max");
    await service.createIncome({ occurredOn: "2026-10-25", description: "One more", source: "manual", reviewStatus: "confirmed", accountId: aggregateAccount, amountMinor: "1", categoryId: incomeCategory }, "aggregate-income-one");
    assert.equal(await service.accountBalance(aggregateAccount), 9223372036854775808n);
    assert.equal((await service.listAccounts()).find(account => account.id === aggregateAccount)?.balanceMinor, 9223372036854775808n);
    assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.incomeMinor, "9223372036854775808");
    const overdueStatement = await service.createStatement({ cardAccountId: automaticCard, cycleStartOn: "2026-09-21", closingOn: "2026-10-20", dueOn: "2026-10-28" });
    const entriesBeforeClose = await pool.query("SELECT count(*)::int AS count FROM account_entries");
    const scheduledClosures = await Promise.all(["close-auto-a", "close-auto-b"].map(() => service.closeDueAutomaticStatements("2026-10-26T12:00:00.000Z")));
    assert.equal(scheduledClosures.reduce((sum, result) => sum + result.closedCount, 0), 1);
    const closedStatement = await service.statementDetail(overdueStatement.id);
    assert.equal(closedStatement.status, "paid");
    assert.equal(closedStatement.remainingMinor, 0n);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM account_entries")).rows[0]!.count, entriesBeforeClose.rows[0]!.count);
    const metadata = { occurredOn: "2026-10-25", description: "Salary", source: "manual" as const, reviewStatus: "confirmed" as const };
    const salary = await service.createIncome({ ...metadata, accountId: cashAccount, amountMinor: "50000", categoryId: incomeCategory }, "service-salary");
    assert.equal(await service.accountBalance(cashAccount), 100000n);
    await service.correctTransaction({
      transactionId: salary.value.id, reason: "Correct description", metadata: { description: "Salary corrected" },
      allocations: [{ categoryId: incomeCategory, amountMinor: "50000" }],
    }, "service-salary-correction", { actor: "integration-test", source: "manual" });
    const secondRevision = await service.correctTransaction({
      transactionId: salary.value.id, reason: "Add note", metadata: { notes: "Reviewed" },
    }, "service-salary-correction-2", { actor: "integration-test", source: "manual" });
    assert.equal(secondRevision.value.revisionNumber, 2);
    const history = await service.transactionHistory("2026-10-01", "2026-10-31");
    assert.equal(history.find((transaction) => transaction.id === salary.value.id)?.description, "Salary corrected");
    assert.equal(history.find((transaction) => transaction.id === salary.value.id)?.notes, "Reviewed");
    assert.equal(history.find((transaction) => transaction.id === salary.value.id)?.revisions.length, 2);
    assert.equal(history.find((transaction) => transaction.id === salary.value.id)?.allocations[0]?.amountMinor, 50000n);

    const forecast = await service.createExpenseForecast({ accountId: cashAccount, expectedOn: "2026-10-30", amountMinor: "2000", categoryId: expenseCategory, description: "Projected expense" }, "service-forecast");
    assert.equal(await service.accountBalance(cashAccount), 100000n);
    assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31", "BRL")).find((item) => item.id === forecast.value.id)?.status, "projected");
    const realized = await service.realizeExpenseForecast(forecast.value.id, { occurredOn: "2026-10-26", paymentMethod: "debit", source: "manual", reviewStatus: "confirmed" }, "service-realize-forecast");
    assert.equal(realized.value.forecast.status, "realized");
    assert.equal(realized.value.forecast.realizedTransactionId, realized.value.transaction.id);
    assert.equal(await service.accountBalance(cashAccount), 98000n);
    const duplicateForecast = randomUUID();
    await pool.query("INSERT INTO expense_forecasts (id, account_id, expected_on, amount_minor, category_id, description, currency) VALUES ($1, $2, '2026-10-31', 2000, $3, 'Duplicate link', 'BRL')", [duplicateForecast, cashAccount, expenseCategory]);
    await assert.rejects(pool.query("UPDATE expense_forecasts SET status = 'realized', realized_transaction_id = $1 WHERE id = $2", [realized.value.transaction.id, duplicateForecast]));
    await assert.rejects(pool.query("INSERT INTO expense_forecasts (id, account_id, expected_on, amount_minor, description, currency) VALUES ($1, $2, '2026-10-31', 100, 'Invalid card forecast', 'BRL')", [randomUUID(), cardId]));

    const cancelledForecast = await service.createExpenseForecast({ accountId: cashAccount, expectedOn: "2026-10-31", amountMinor: "500", categoryId: expenseCategory, description: "Cancelled expense" }, "service-cancel-forecast");
    const cancelled = await service.cancelExpenseForecast(cancelledForecast.value.id, "service-cancel-forecast-action");
    assert.equal(cancelled.value.status, "cancelled");

    const contestedForecast = await service.createExpenseForecast({ accountId: cashAccount, expectedOn: "2026-10-31", amountMinor: "700", categoryId: expenseCategory, description: "Concurrent forecast" }, "contested-forecast");
    const forecastRealizations = await Promise.allSettled(["forecast-race-a", "forecast-race-b"].map(key => service.realizeExpenseForecast(contestedForecast.value.id, { occurredOn: "2026-10-27", paymentMethod: "debit", source: "manual", reviewStatus: "confirmed" }, key)));
    assert.equal(forecastRealizations.filter(result => result.status === "fulfilled").length, 1);
    assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31", "BRL")).find(item => item.id === contestedForecast.value.id)?.status, "realized");

    const contestedIncome = await service.createIncome({ ...metadata, accountId: cashAccount, amountMinor: "100", categoryId: incomeCategory }, "contested-reversal-income");
    const reversals = await Promise.allSettled(["reverse-race-a", "reverse-race-b"].map(key => service.reverseTransaction({ transactionId: contestedIncome.value.id, occurredOn: "2026-10-27", reason: "Duplicate" }, key, { actor: "integration-test", source: "manual" })));
    assert.equal(reversals.filter(result => result.status === "fulfilled").length, 1);
    assert.equal((await repository.transaction(tx => tx.transactions.list("2026-10-01", "2026-10-31"))).filter(transaction => transaction.kind === "adjustment" && transaction.relatedTransactionId === contestedIncome.value.id).length, 1);
    await assert.rejects(pool.query("INSERT INTO transactions (id, kind, occurred_on, description, source, related_transaction_id) VALUES ($1, 'adjustment', '2026-10-27', 'Duplicate reversal', 'manual', $2)", [randomUUID(), contestedIncome.value.id]));

    await assert.rejects(pool.query("UPDATE transactions SET description = 'mutated' WHERE id = $1", [salary.value.id]));
    const persistedAllocation = await pool.query("INSERT INTO category_allocations (transaction_id, category_id, amount_minor) VALUES ($1, $2, 50000) RETURNING id", [salary.value.id, incomeCategory]);
    await assert.rejects(pool.query("UPDATE category_allocations SET amount_minor = 1 WHERE id = $1", [persistedAllocation.rows[0]!.id]));
    await assert.rejects(pool.query("DELETE FROM expense_forecasts WHERE id = $1", [forecast.value.id]));
    const purchase = await service.createCreditPurchase({
      ...metadata,
      description: "Purchase",
      cardAccountId: serviceCard,
      totalAmountMinor: "1000",
      installmentCount: 1,
      allocations: [{ categoryId: expenseCategory, amountMinor: "1000" }],
    }, "service-purchase");
    const serviceStatementId = purchase.value.items[0]!.statementId;
    await service.closeStatement(serviceStatementId, "service-close-statement");
    await service.payStatement({
      ...metadata,
      statementId: serviceStatementId,
      fromAccountId: cashAccount,
      amountMinor: "1000",
    }, "service-payment");
    assert.equal(await service.accountBalance(cashAccount), 96300n);
    assert.equal(await service.accountBalance(serviceCard), 0n);

    const settings = await service.cardSettings(serviceCard);
    assert.equal(settings.reportingAccountId, null);
    await service.configureCard({ ...settings, reportingAccountId: checkingId }, "service-report-link");
    const { reportingAccountId, ...legacySettings } = await service.cardSettings(serviceCard);
    assert.equal(reportingAccountId, checkingId);
    await service.configureCard(legacySettings, "service-report-omit");
    const spending = () => service.spendingReport("2026-01-01", "2026-12-31", checkingId);
    assert.deepEqual((await spending()).paymentMethods, [{ method: "credit", amountMinor: "1000" }]);
    await service.configureCard({ ...legacySettings, reportingAccountId: null }, "service-report-unlink");
    assert.deepEqual((await spending()).paymentMethods, []);

    const orderIds = [randomUUID(), randomUUID(), randomUUID()];
    const orderClient = await pool.connect();
    try {
      await orderClient.query("BEGIN");
      await orderClient.query(`INSERT INTO transactions (id, kind, occurred_on, description, source, created_at) VALUES
        ($1, 'income', '2027-01-01', 'Older', 'manual', '2027-01-01T10:00:00Z'),
        ($2, 'income', '2027-01-01', 'Newer', 'manual', '2027-01-01T12:00:00Z'),
        ($3, 'income', '2027-01-02', 'Later date', 'manual', '2027-01-01T09:00:00Z')`, orderIds);
      for (const id of orderIds) await orderClient.query("INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ($1, $2, 1)", [id, cashAccount]);
      await orderClient.query("COMMIT");
    } catch (error) {
      await orderClient.query("ROLLBACK");
      throw error;
    } finally { orderClient.release(); }
    const orderedHistory = await service.transactionHistory("2027-01-01", "2027-01-02");
    assert.deepEqual(orderedHistory.map(item => item.id), [orderIds[2], orderIds[1], orderIds[0]]);

    const investmentAccount = { name: "Corretora", institutionId, type: "investment" as const, currency: "BRL", openingDate: "2027-01-01",
      openingBalanceMinor: 100n, openingInvestments: { fixed_income: "9223372036854775807", stocks: "1234" } };
    const insertOpening = (type: string, opening: unknown) => pool.query(
      "INSERT INTO accounts (institution_id, name, type, currency, opening_date, opening_investments) VALUES ($1, 'Invalid scope', $2, 'BRL', '2027-01-01', $3::jsonb)",
      [institutionId, type, JSON.stringify(opening)],
    );
    for (const invalid of [{}, { bonds: "1" }, { stocks: "0" }, { stocks: 12 }, { stocks: ["1"] }, { stocks: "9223372036854775808" }]) {
      await assert.rejects(insertOpening("investment", invalid), { code: "23514" });
    }
    await assert.rejects(insertOpening("checking", { stocks: "1" }), { code: "23514" });
    const [accountA, accountB] = await Promise.all([
      service.createAccount(investmentAccount, "investment-account-concurrent"),
      service.createAccount(investmentAccount, "investment-account-concurrent"),
    ]);
    assert.equal(accountA, accountB);
    assert.deepEqual((await service.listAccounts()).find(account => account.id === accountA)?.openingInvestments, investmentAccount.openingInvestments);
    const contribution = { fromAccountId: cashAccount, toAccountId: accountA, amountMinor: "575", occurredOn: "2027-01-03", description: "Aporte", source: "hermes" as const, reviewStatus: "confirmed" as const };
    const replays = await Promise.all([
      service.createTransfer(contribution, "investment-contribution-concurrent"),
      service.createTransfer(contribution, "investment-contribution-concurrent"),
    ]);
    assert.deepEqual(replays.map(result => result.replayed).sort(), [false, true]);
    const investment = (await service.monthlySummary("2027-01-01", "2027-01-31")).investments;
    assert.equal(investment?.consolidated.cashMinor, "675");
    assert.equal(investment?.consolidated.contributionCount, 1);
    assert.equal(investment?.consolidated.contributionMinor, "575");
    assert.deepEqual(investment?.consolidated.openingByCategory, investmentAccount.openingInvestments);
    const portfolioId = await service.createAccount({ ...investmentAccount, openingDate: "2026-01-01" }, "portfolio-account");
    const position = { accountId: portfolioId, referenceOn: "2026-01-31", cashMinor: "5", byCategory: { stocks: "0" } };
    const inserts = await Promise.allSettled(["position-a", "position-b"].map(key => service.recordInvestmentPosition(position, key, "manual")));
    assert.equal(inserts.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(inserts.find(result => result.status === "rejected")?.reason.code, "CONFLICT");
    const [original, opening] = await service.investmentPositionHistory(portfolioId);
    assert.equal(original.byCategory.stocks, "0");
    assert.equal(opening.source, "opening");
    const replacement = { ...position, replacesId: original.id!, byCategory: { stocks: "500" } };
    const positionCorrections = await Promise.allSettled(["correction-a", "correction-b"].map(key => service.recordInvestmentPosition(replacement, key, "hermes")));
    assert.equal(positionCorrections.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(positionCorrections.find(result => result.status === "rejected")?.reason.code, "CONFLICT");
    const [latest] = await service.investmentPositionHistory(portfolioId);
    assert.equal(latest.replacesId, original.id);
    assert.equal(latest.changeByCategory.stocks, "-734");
    assert.equal((await pool.query("SELECT id FROM investment_positions WHERE account_id = $1", [portfolioId])).rowCount, 2);
    await assert.rejects(pool.query("INSERT INTO investment_positions (account_id, reference_on, cash_minor, by_category, source) VALUES ($1, '2026-02-28', 0, '{}'::jsonb, 'manual')", [cashAccount]), { code: "23503" });
    await assert.rejects(pool.query("INSERT INTO investment_positions (account_id, reference_on, cash_minor, by_category, source) VALUES ($1, '2026-02-28', 0, $2::jsonb, 'manual')", [portfolioId, JSON.stringify({ stocks: "-1" })]), { code: "23514" });

    const move = { accountId: portfolioId, referenceOn: position.referenceOn, expectedPositionId: latest.id, category: "stocks" as const,
      fromPurpose: "strategic" as const, toPurpose: "reserve" as const, amountMinor: "300" };
    const moves = await Promise.allSettled(["a", "b"].map(key => service.reclassifyInvestmentPosition(move, "move-" + key, "hermes")));
    assert.equal(moves.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(moves.find(result => result.status === "rejected")?.reason.code, "CONFLICT");
    const [classified] = await service.investmentPositionHistory(portfolioId);
    assert.equal(classified.purpose?.reserveByCategory.stocks, "300");
    assert.equal(classified.byCategory.stocks, "200");
    assert.equal(classified.usesOpeningCash, false);
    const openingInvestments = { fixed_income: "100000" };
    const reserveId = await service.createAccount({ ...investmentAccount, name: "Reserva", openingDate: "2026-01-01",
      openingInvestments, openingReserveByCategory: openingInvestments }, "reserve-opening");
    const wealth = async () => BigInt((await service.monthlySummary("2026-01-01", "2026-01-31")).investments!.knownFinancialWealthMinor);
    const beforeCorrection = await wealth();
    await service.correctOpeningBalance({ accountId: reserveId, expectedOpeningBalanceMinor: "100",
      openingBalanceMinor: "300", reason: "Correção do caixa" }, "correct-reserve-opening");
    assert.equal(await wealth(), beforeCorrection + 200n);
    const [reserveOpening] = await service.investmentPositionHistory(reserveId);
    assert.equal(reserveOpening.usesOpeningCash, true);
    assert.equal(reserveOpening.cashMinor, "300");
    assert.equal((await service.investmentLots(reserveId)).reconciliation, undefined);
    await service.configureReserve({ version: null, goalMinor: null, goalMonths: 6, essentialCategoryIds: [] }, "months", "manual");
    assert.equal((await service.monthlySummary("2026-01-01", "2026-01-31")).investments?.reserve.settings.goalMonths, 6);
    await assert.rejects(pool.query("UPDATE reserve_settings SET goal_minor = 1"), { code: "23514" });
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    await admin.end();
  }
});
