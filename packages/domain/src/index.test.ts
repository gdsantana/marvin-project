import assert from "node:assert/strict";
import test from "node:test";
import { dailySpendingSchema, lotBookSchema, reportTrendsQuerySchema, reportTrendsSchema, accountWithBalanceSchema, categoryReportResponseSchema, createAccountSchema, createExpenseSchema, correctTransactionSchema, derivedMinorAmountSchema, minorAmountSchema, monthlySummarySchema, positiveMinorAmountSchema, reverseTransactionSchema, statementForecastEntrySchema, transactionAuditContextSchema, transactionCorrectionResponseSchema, transactionReversedResponseSchema } from "@finance/contracts";
import {
  addMonths, DomainError, FinanceService, splitInstallments,
  type Statement,
} from "./index.js";
import { MemoryRepository } from "./memory.js";

const metadata = { occurredOn: "2026-10-25", description: "Compra", source: "manual" as const, reviewStatus: "confirmed" as const };

test("parcelas usam BigInt, resto na última e calendário civil", () => {
  assert.deepEqual(splitInstallments(100000n, 3), [33333n, 33333n, 33334n]);
  assert.throws(() => splitInstallments(2n, 3));
  assert.equal(addMonths("2026-01-31", 1, 31), "2026-02-28");
});

test("schemas rejeitam alocação negativa e valores fora do BIGINT", () => {
  assert.equal(minorAmountSchema.safeParse("9223372036854775808").success, false);
  for (const value of ["abc", "1.2", "", "--1", "9223372036854775808", "-9223372036854775809"]) {
    assert.doesNotThrow(() => minorAmountSchema.safeParse(value));
    assert.equal(minorAmountSchema.safeParse(value).success, false);
  }
  for (const value of ["abc", "1.2", "", "0", "-1", "9223372036854775808"]) {
    assert.doesNotThrow(() => positiveMinorAmountSchema.safeParse(value));
    assert.equal(positiveMinorAmountSchema.safeParse(value).success, false);
  }
  assert.equal(minorAmountSchema.safeParse("-9223372036854775808").success, true);
  assert.equal(minorAmountSchema.safeParse("9223372036854775807").success, true);
  assert.equal(positiveMinorAmountSchema.safeParse("9223372036854775807").success, true);
  assert.equal(createExpenseSchema.safeParse({ ...metadata, accountId: crypto.randomUUID(), amountMinor: "100", paymentMethod: "debit", allocations: [{ categoryId: null, amountMinor: "-100" }] }).success, false);
});

test("contratos de resumo aceitam mapas vazios e BRL, rejeitam EUR e domínio recusa conta EUR", async () => {
  const base = { from: "2026-10-01", to: "2026-10-31", balancesByCurrency: {}, incomeMinorByCurrency: {}, expenseMinorByCurrency: {} };
  assert.equal(monthlySummarySchema.safeParse(base).success, true);
  assert.equal(monthlySummarySchema.safeParse({ ...base, balancesByCurrency: { BRL: "0" } }).success, true);
  assert.equal(monthlySummarySchema.safeParse({ ...base, balancesByCurrency: { EUR: "0" } }).success, false);
  assert.equal(createAccountSchema.safeParse({ name: "Euro", type: "checking", currency: "EUR", openingBalanceMinor: "0", openingDate: "2026-01-01", institutionId: null }).success, false);
  const service = new FinanceService(new MemoryRepository());
  await assert.rejects(() => service.createAccount({ name: "Euro", type: "checking", currency: "EUR", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "eur-domain"), { code: "CURRENCY_MISMATCH" });
});

test("contratos de correção derivam autoria do contexto confiável e tipam respostas distintas", () => {
  const transactionId = crypto.randomUUID();
  const correction = correctTransactionSchema.parse({ transactionId, reason: "Fix", actor: "untrusted", source: "hermes", metadata: { description: "Corrected" } });
  const reversal = reverseTransactionSchema.parse({ transactionId, occurredOn: "2026-10-25", reason: "Void", actor: "untrusted", source: "hermes" });
  assert.equal("actor" in correction, false);
  assert.equal("source" in correction, false);
  assert.equal("actor" in reversal, false);
  assert.deepEqual(transactionAuditContextSchema.parse({ actor: "authenticated-owner", source: "hermes" }), { actor: "authenticated-owner", source: "hermes" });
  assert.equal(transactionCorrectionResponseSchema.safeParse({ ok: false, error: { code: "CONFLICT", message: "conflict" } }).success, true);
  assert.equal(transactionReversedResponseSchema.safeParse({ ok: false, error: { code: "CONFLICT", message: "conflict" } }).success, true);
});

test("outputs financeiros agregados aceitam BigInt arbitrário sem ampliar inputs persistidos", () => {
  const huge = "18446744073709551614";
  assert.equal(minorAmountSchema.safeParse(huge).success, false);
  assert.equal(derivedMinorAmountSchema.safeParse(huge).success, true);
  const account = { id: crypto.randomUUID(), institutionId: null, name: "Checking", type: "checking" as const, currency: "BRL", openingBalanceMinor: "1", openingDate: "2026-01-01", isArchived: false, balanceMinor: huge };
  assert.equal(accountWithBalanceSchema.safeParse(account).success, true);
  assert.equal(monthlySummarySchema.safeParse({ from: "2026-10-01", to: "2026-10-31", balancesByCurrency: { BRL: huge }, incomeMinorByCurrency: { BRL: huge }, expenseMinorByCurrency: { BRL: "0" } }).success, true);
  assert.equal(statementForecastEntrySchema.safeParse({ statementId: crypto.randomUUID(), dueOn: "2026-10-31", billedMinor: `-${huge}`, paidMinor: "0", remainingMinor: `-${huge}` }).success, true);
  assert.equal(createAccountSchema.safeParse({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: "0", openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "Mars/Phobos", billingMode: "automatic" } }).success, false);
});

test("saldo anterior à abertura é zero e relatórios carregam uma projeção por transação", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const account = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 1250n, openingDate: "2026-10-10", institutionId: null }, "cutoff-account");
  assert.equal(await service.accountBalance(account, "2026-10-09"), 0n);
  assert.equal((await service.listAccounts("2026-10-09")).find(row => row.id === account)?.balanceMinor, 0n);
  const beforeTransactions = repository.transactionCount, beforeLoads = repository.reportingLoadCount;
  await service.monthlySummary("2026-10-01", "2026-10-31");
  assert.equal(repository.transactionCount, beforeTransactions + 1);
  assert.equal(repository.reportingLoadCount, beforeLoads + 1);
  const beforeSeriesTransactions = repository.transactionCount, beforeSeriesLoads = repository.reportingLoadCount;
  const series = await service.monthlySeries("2026-10-01", "2026-11-30");
  assert.equal(series.length, 2);
  assert.equal(repository.transactionCount, beforeSeriesTransactions + 1);
  assert.equal(repository.reportingLoadCount, beforeSeriesLoads + 1);
});

test("preview e commit de compra parcelada respeitam vencimento já persistido", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "due-existing-card");
  const category = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "due-existing-category");
  const statement = await service.createStatement({ cardAccountId: card, cycleStartOn: "2026-09-21", closingOn: "2026-10-20", dueOn: "2026-10-30" });
  const input = { ...metadata, occurredOn: "2026-10-19", operation: "credit_purchase" as const, cardAccountId: card, totalAmountMinor: "300", installmentCount: 1, allocations: [{ categoryId: category, amountMinor: "300" }] };
  const preview = await service.previewTransaction(input);
  assert.equal(preview.installments?.[0]?.dueOn, "2026-10-30");
  const committed = await service.createCreditPurchase(input, "existing-due-purchase");
  assert.equal(committed.value.items[0]?.statementId, statement.id);
  assert.equal(repository.statements.get(statement.id)?.dueOn, "2026-10-30");
});

test("reembolso de despesa revertida é recusado no preview e no commit; fechamento no dia de corte avança ciclo", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const checking = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 10000n, openingDate: "2026-01-01", institutionId: null }, "refund-reversed-account");
  const category = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "refund-reversed-category");
  const original = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "500", paymentMethod: "pix", allocations: [{ categoryId: category, amountMinor: "500" }] }, "refund-reversed-expense");
  await service.reverseTransaction({ transactionId: original.value.id, occurredOn: "2026-10-26", reason: "Duplicada" }, "refund-reversed-reversal", { actor: "owner", source: "manual" });
  const refund = { ...metadata, operation: "refund" as const, originalTransactionId: original.value.id, amountMinor: "100", accountId: checking };
  await assert.rejects(() => service.previewTransaction(refund), { code: "INVALID_REFUND" });
  await assert.rejects(() => service.createRefund(refund, "refund-reversed-commit"), { code: "INVALID_REFUND" });

  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "refund-cutoff-card");
  const purchase = await service.createCreditPurchase({ ...metadata, occurredOn: "2026-10-19", cardAccountId: card, totalAmountMinor: "500", installmentCount: 1, allocations: [{ categoryId: category, amountMinor: "500" }] }, "refund-cutoff-purchase");
  const postedOnClosing = { ...metadata, occurredOn: "2026-10-19", postedOn: "2026-10-20", operation: "refund" as const, originalTransactionId: purchase.value.transaction.id, amountMinor: "100", accountId: card };
  const cutoffPreview = await service.previewTransaction(postedOnClosing);
  assert.equal(cutoffPreview.statementPlan?.closingOn, "2026-11-20");
  const committedRefund = await service.createRefund(postedOnClosing, "refund-cutoff-commit");
  assert.equal(repository.items.find(item => item.sourceTransactionId === committedRefund.value.id)?.statementId, cutoffPreview.statementId ?? [...repository.statements.values()].find(statement => statement.closingOn === "2026-11-20")?.id);
});

test("status derivado da fatura prioriza aberta, atraso, parcial, quitada e crédito", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2020-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "derived-status-card");
  const addBill = async (closing: string, due: string, status: Statement["status"], billed: bigint, paid = 0n) => {
    const statement = await service.createStatement({ cardAccountId: card, cycleStartOn: closing.slice(0, 7) + "-01", closingOn: closing, dueOn: due });
    repository.statements.set(statement.id, { ...statement, status });
    if (billed) repository.items.push({ id: crypto.randomUUID(), statementId: statement.id, sourceTransactionId: crypto.randomUUID(), installmentPlanId: null, installmentNumber: null, itemType: "adjustment", amountMinor: billed, description: "bill" });
    if (paid) repository.payments.push({ id: crypto.randomUUID(), statementId: statement.id, transferTransactionId: crypto.randomUUID(), amountMinor: paid });
    return statement;
  };
  const open = await addBill("2020-01-20", "2020-01-28", "open", 100n);
  const overdue = await addBill("2020-02-20", "2020-02-28", "closed", 100n);
  const partial = await addBill("2020-03-20", "2020-03-28", "closed", 100n, 20n);
  const credit = await addBill("2020-04-20", "2020-04-28", "closed", -50n);
  assert.equal((await service.statementDetail(open.id)).status, "open");
  assert.equal((await service.statementDetail(overdue.id)).status, "overdue");
  assert.equal((await service.statementDetail(partial.id)).status, "overdue");
  assert.equal((await service.statementDetail(credit.id)).status, "paid");
  assert.equal((await service.statementDetail(credit.id)).creditBalanceMinor, 50n);
  const future = await addBill("2099-04-20", "2099-04-28", "closed", 100n);
  assert.equal((await service.statementDetail(future.id)).status, "closed");
});

test("realização idempotente não duplica lançamentos e previsões antigas opcionais permanecem visíveis", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const account = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 10000n, openingDate: "2020-01-01", institutionId: null }, "forecast-idem-account");
  const category = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "forecast-idem-category");
  const forecast = await service.createExpenseForecast({ accountId: account, expectedOn: "2020-02-01", description: "Conta antiga", amountMinor: "500", categoryId: category }, "forecast-idem-create");
  assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31")).length, 0);
  assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31", undefined, true)).length, 1);
  const realize = { occurredOn: "2026-10-25", paymentMethod: "pix" as const, source: "manual" as const, reviewStatus: "confirmed" as const };
  const first = await service.realizeExpenseForecast(forecast.value.id, realize, "forecast-realize-idem");
  const second = await service.realizeExpenseForecast(forecast.value.id, realize, "forecast-realize-idem");
  assert.equal(second.replayed, true);
  assert.equal(repository.entries.filter(entry => entry.transactionId === first.value.transaction.id).length, 1);
  assert.equal(repository.transactions.size, 1);
});

test("estorno de compra parcelada após pagamento preserva parcelas pagas e credita o valor exato", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 50000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "installment-refund-card");
  const bank = await service.createAccount({ name: "Banco", type: "checking", currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null }, "installment-refund-bank");
  const category = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "installment-refund-category");
  const purchase = await service.createCreditPurchase({ ...metadata, occurredOn: "2026-10-10", cardAccountId: card, totalAmountMinor: "1000", installmentCount: 3, allocations: [{ categoryId: category, amountMinor: "1000" }] }, "installment-refund-purchase");
  const firstItem = purchase.value.items[0]!;
  const firstStatement = repository.statements.get(firstItem.statementId)!;
  await service.closeStatement(firstStatement.id, "installment-refund-close");
  await service.payStatement({ ...metadata, statementId: firstStatement.id, fromAccountId: bank, amountMinor: firstItem.amountMinor.toString() }, "installment-refund-pay");
  const beforeItems = [...repository.items], beforePayments = [...repository.payments];
  const input = { ...metadata, originalTransactionId: purchase.value.transaction.id, amountMinor: "1000", accountId: card };
  const refund = await service.createRefund(input, "installment-refund-create");
  const replay = await service.createRefund(input, "installment-refund-create");
  assert.equal(replay.replayed, true);
  assert.deepEqual(repository.items.filter(item => item.installmentPlanId === purchase.value.plan.id), beforeItems.filter(item => item.installmentPlanId === purchase.value.plan.id));
  assert.deepEqual(repository.payments, beforePayments);
  assert.equal(repository.items.find(item => item.sourceTransactionId === refund.value.id)?.amountMinor, -1000n);
  assert.equal(repository.items.length, beforeItems.length + 1);
  assert.equal(repository.payments.length, beforePayments.length);
});

test("statementForecast includePending inclui fatura vencida em aberto e omite fatura antiga quitada", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2020-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "forecast-statement-card");
  const open = await service.createStatement({ cardAccountId: card, cycleStartOn: "2020-01-01", closingOn: "2020-01-20", dueOn: "2020-01-28" });
  const paid = await service.createStatement({ cardAccountId: card, cycleStartOn: "2020-02-01", closingOn: "2020-02-20", dueOn: "2020-02-28" });
  for (const statement of [open, paid]) repository.items.push({ id: crypto.randomUUID(), statementId: statement.id, sourceTransactionId: crypto.randomUUID(), installmentPlanId: null, installmentNumber: null, itemType: "adjustment", amountMinor: 500n, description: "Conta" });
  repository.payments.push({ id: crypto.randomUUID(), statementId: paid.id, transferTransactionId: crypto.randomUUID(), amountMinor: 500n });
  assert.equal(Object.values(await service.statementForecast("2026-10-01", "2026-10-31")).flat().length, 0);
  const pending = Object.values(await service.statementForecast("2026-10-01", "2026-10-31", true)).flat();
  assert.deepEqual(pending.map(row => row.statementId), [open.id]);
});

test("saldos, crédito disponível e totais de fatura derivados excedem BIGINT sem perder precisão", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Large card", type: "credit_card", currency: "BRL", openingBalanceMinor: 1n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 9223372036854775807n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "large-card");
  assert.equal(await service.availableCredit(card), 9223372036854775808n);
  const statement = await service.createStatement({ cardAccountId: card, cycleStartOn: "2026-10-01", closingOn: "2026-10-20", dueOn: "2026-10-28" });
  repository.items.push({ id: crypto.randomUUID(), statementId: statement.id, sourceTransactionId: crypto.randomUUID(), installmentPlanId: null, installmentNumber: null, itemType: "adjustment", amountMinor: 9223372036854775807n, description: "A" }, { id: crypto.randomUUID(), statementId: statement.id, sourceTransactionId: crypto.randomUUID(), installmentPlanId: null, installmentNumber: null, itemType: "adjustment", amountMinor: 9223372036854775807n, description: "B" });
  repository.payments.push({ id: crypto.randomUUID(), statementId: statement.id, transferTransactionId: crypto.randomUUID(), amountMinor: 9223372036854775807n });
  const detail = await service.statementDetail(statement.id);
  assert.equal(detail.billedMinor, 18446744073709551614n);
  assert.equal(detail.paidMinor, 9223372036854775807n);
  assert.equal(detail.remainingMinor, 9223372036854775807n);
});

test("receita, despesa, transferência, compra parcelada, reembolso, pagamento parcial e idempotência", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-15T12:00:00Z") });
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const checking = await service.createAccount({ name: "Corrente", type: "checking", currency: "BRL", openingBalanceMinor: 500000n, openingDate: "2026-01-01", institutionId: null }, "account-checking");
  const savings = await service.createAccount({ name: "Poupança", type: "savings", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "account-savings");
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 1000000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "account-card");
  assert.equal(repository.settings.get(card)?.creditLimitMinor, 1000000n);
  const expenseCategory = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "category-expense");
  const incomeCategory = await service.createCategory({ name: "Salário", type: "income", parentId: null }, "category-income");
  await service.configureCard({ accountId: card, creditLimitMinor: 1000000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" }, "card-settings");
  await assert.rejects(() => service.configureCard({ accountId: card, creditLimitMinor: 1000000n, closingDay: 20, dueDay: 28, billingTimezone: "Mars/Phobos", billingMode: "automatic" }, "invalid-card-settings"), { code: "VALIDATION_ERROR" });
  await service.createIncome({ ...metadata, accountId: checking, amountMinor: "500000", categoryId: incomeCategory }, "salary-1");
  await assert.rejects(() => service.createCashback({ ...metadata, accountId: checking, amountMinor: "500000", categoryId: incomeCategory }, "salary-1"), (error: unknown) => error instanceof DomainError && error.code === "IDEMPOTENCY_CONFLICT");
  const expense = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "10000", paymentMethod: "debit", allocations: [{ categoryId: expenseCategory, amountMinor: "10000" }] }, "expense-1");
  assert.equal(await service.accountBalance(checking), 990000n);
  assert.equal(await service.accountBalance(checking, "2025-12-31"), 0n);
  await service.createTransfer({ ...metadata, fromAccountId: checking, toAccountId: savings, amountMinor: "1000" }, "transfer-1");
  assert.equal(await service.accountBalance(checking) + await service.accountBalance(savings), 990000n);
  const history = await service.transactionHistory("2026-10-01", "2026-10-31");
  assert.equal(history.find(item => item.kind === "expense")?.entries[0]?.accountName, "Corrente");
  assert.equal(history.find(item => item.kind === "expense")?.allocations[0]?.categoryName, "Casa");
  const kinds = async (filter: Parameters<typeof service.transactionHistory>[2]) => (await service.transactionHistory("2026-10-01", "2026-10-31", filter)).map(item => item.kind);
  assert.deepEqual(await kinds({ accountId: savings }), ["transfer"]);
  assert.deepEqual(await kinds({ categoryId: expenseCategory }), ["expense"]);
  assert.deepEqual(await kinds({ accountId: savings, categoryId: expenseCategory }), []);
  assert.deepEqual((await service.transactionHistory("2026-10-01", "2026-10-31", { accountId: checking })), history);
  await assert.rejects(service.transactionHistory("2026-10-01", "2026-10-31", { accountId: expenseCategory }), { code: "NOT_FOUND" });
  await assert.rejects(service.transactionHistory("2026-10-01", "2026-10-31", { categoryId: savings }), { code: "NOT_FOUND" });

  const entryCountBeforePreview = repository.entries.length;
  const preview = await service.previewTransaction({ ...metadata, operation: "expense", accountId: checking, amountMinor: "2500", paymentMethod: "pix", allocations: [{ categoryId: expenseCategory, amountMinor: "2500" }] });
  assert.deepEqual(preview.entries, [{ accountId: checking, amountMinor: "-2500" }]);
  assert.equal(repository.entries.length, entryCountBeforePreview);

  const purchase = await service.createCreditPurchase({ ...metadata, cardAccountId: card, totalAmountMinor: "100000", installmentCount: 3, allocations: [{ categoryId: expenseCategory, amountMinor: "70000" }, { categoryId: expenseCategory, amountMinor: "30000" }] }, "purchase-1");
  assert.deepEqual(purchase.value.items.map(item => item.amountMinor), [33333n, 33333n, 33334n]);
  assert.deepEqual(purchase.value.items.map(item => repository.statements.get(item.statementId)?.dueOn), ["2026-11-28", "2026-12-28", "2027-01-28"]);
  assert.equal(await service.accountBalance(card), -100000n);
  assert.equal(await service.availableCredit(card), 900000n);
  assert.equal((await service.listAccounts()).find(account => account.id === card)?.availableCreditMinor, 900000n);

  const refund = await service.createRefund({ ...metadata, originalTransactionId: purchase.value.transaction.id, amountMinor: "10000", accountId: card }, "refund-1");
  assert.equal(repository.allocations.filter(row => row.transactionId === refund.value.id).reduce((sum, row) => sum + row.amountMinor, 0n), 10000n);
  assert.equal(repository.transactions.get(refund.value.id)?.kind, "refund");
  const report = await service.monthlyReport("2026-10-01", "2026-10-31");
  assert.equal(report.BRL?.incomeMinor, "500000");
  assert.equal(report.BRL?.expenseMinor, "100000");

  const firstStatement = repository.statements.get(purchase.value.items[0]!.statementId)!;
  const closeResult = await service.closeStatement(firstStatement.id, "close-first-statement");
  assert.equal(closeResult.value.status, "closed");
  assert.equal((await service.closeStatement(firstStatement.id, "close-first-statement")).replayed, true);
  const paymentInput = { ...metadata, statementId: firstStatement.id, fromAccountId: checking, amountMinor: "20000" };
  const paid = await service.payStatement(paymentInput, "payment-1");
  const replay = await service.payStatement(paymentInput, "payment-1");
  assert.equal(replay.replayed, true);
  assert.equal(repository.payments.length, 1);
  assert.equal(await service.accountBalance(checking), 969000n);
  assert.equal(await service.accountBalance(card), -70000n);
  assert.equal(await service.availableCredit(card), 930000n);
  assert.equal((await service.statementDetail(firstStatement.id)).status, "partially_paid");
  await assert.rejects(() => service.reverseTransaction({ transactionId: paid.value.transaction.id, occurredOn: "2026-10-27", reason: "Pagamento" }, "reverse-payment", { actor: "owner", source: "manual" }), { code: "CONFLICT" });
  await assert.rejects(() => service.payStatement({ ...paymentInput, amountMinor: "1" }, "payment-1"), (error: unknown) => error instanceof DomainError && error.code === "IDEMPOTENCY_CONFLICT");
  await assert.rejects(() => service.createExpense({ ...metadata, occurredOn: "2025-12-31", accountId: checking, amountMinor: "1", paymentMethod: "pix", allocations: [{ categoryId: expenseCategory, amountMinor: "1" }] }, "before-opening"), (error: unknown) => error instanceof DomainError && error.code === "VALIDATION_ERROR");
  await assert.rejects(() => service.payStatement({ ...paymentInput, fromAccountId: card, amountMinor: "1" }, "bad-payment"), (error: unknown) => error instanceof DomainError && error.code === "INVALID_ACCOUNT_TYPE");
  assert.ok(paid.value.transaction.id);
  assert.equal(expense.value.kind, "expense");
});

test("vencimento em/antes do fechamento cai no mês seguinte e fatura fechada não é reescrita", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 20, billingTimezone: "Europe/Warsaw", billingMode: "manual" } }, "auto-card");
  await service.configureCard({ accountId: card, creditLimitMinor: null, closingDay: 20, dueDay: 20, billingTimezone: "Europe/Warsaw", billingMode: "manual" }, "auto-card-settings");
  const category = await service.createCategory({ name: "Gasto", type: "expense", parentId: null }, "auto-category");
  const purchase = await service.createCreditPurchase({ ...metadata, cardAccountId: card, totalAmountMinor: "100", installmentCount: 1, allocations: [{ categoryId: category, amountMinor: "100" }] }, "close-purchase");
  const statement = repository.statements.get(purchase.value.items[0]!.statementId)!;
  assert.equal(statement.dueOn, "2026-12-20");
  await service.closeStatement(statement.id, "close-statement");
  await assert.rejects(() => service.createCreditPurchase({ ...metadata, cardAccountId: card, totalAmountMinor: "100", installmentCount: 1, allocations: [{ categoryId: category, amountMinor: "100" }] }, "closed-cycle"), (error: unknown) => error instanceof DomainError && error.code === "CONFLICT");
  await service.configureCard({ accountId: card, creditLimitMinor: null, closingDay: 15, dueDay: 20, billingTimezone: "Europe/Warsaw", billingMode: "manual" }, "changed-settings");
  await assert.rejects(() => service.createCreditPurchase({ ...metadata, occurredOn: "2026-11-01", cardAccountId: card, totalAmountMinor: "100", installmentCount: 1, allocations: [{ categoryId: category, amountMinor: "100" }] }, "overlap-cycle"), (error: unknown) => error instanceof DomainError && error.code === "CONFLICT");
});

test("previsão avulsa só altera saldo no fluxo idempotente de realização; correções e reversões são rastreáveis", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const checking = await service.createAccount({ name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor: 10_000n, openingDate: "2026-01-01", institutionId: null }, "forecast-account");
  const category = await service.createCategory({ name: "Food", type: "expense", parentId: null }, "forecast-category");
  const incomeCategory = await service.createCategory({ name: "Income", type: "income", parentId: null }, "forecast-income-category");
  const forecast = await service.createExpenseForecast({ accountId: checking, expectedOn: "2026-10-30", amountMinor: "2500", categoryId: category, description: "Market" }, "forecast-create");
  assert.equal(await service.accountBalance(checking), 10_000n);
  assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.expenseMinor, undefined);
  assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31", "BRL")).length, 1);
  const realized = await service.realizeExpenseForecast(forecast.value.id, { occurredOn: "2026-10-26", paymentMethod: "debit", source: "manual", reviewStatus: "confirmed" }, "forecast-realize");
  assert.equal(realized.value.transaction.kind, "expense");
  assert.equal(await service.accountBalance(checking), 7_500n);
  assert.equal((await service.realizeExpenseForecast(forecast.value.id, { occurredOn: "2026-10-26", paymentMethod: "debit", source: "manual", reviewStatus: "confirmed" }, "forecast-realize")).replayed, true);
  assert.equal(repository.entries.filter(item => item.transactionId === realized.value.transaction.id).length, 1);

  const cancelled = await service.createExpenseForecast({ accountId: checking, expectedOn: "2026-10-31", amountMinor: "100", categoryId: category, description: "Cancelled" }, "forecast-cancel-create");
  await service.cancelExpenseForecast(cancelled.value.id, "forecast-cancel");
  assert.equal((await service.listExpenseForecasts("2026-10-01", "2026-10-31"))[1]?.status, "cancelled");
  await assert.rejects(() => service.realizeExpenseForecast(cancelled.value.id, { occurredOn: "2026-10-31", paymentMethod: "cash", source: "manual", reviewStatus: "confirmed" }, "forecast-cancelled-realize"), { code: "CONFLICT" });

  const expense = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "500", paymentMethod: "pix", allocations: [{ categoryId: category, amountMinor: "500" }] }, "correctable-expense");
  await service.correctTransaction({ transactionId: expense.value.id, reason: "Classificação corrigida", metadata: { description: "Lunch" }, allocations: [{ categoryId: category, amountMinor: "500" }] }, "revision-one", { actor: "owner", source: "manual" });
  await service.correctTransaction({ transactionId: expense.value.id, reason: "Metadados revisados", metadata: { notes: "Revisão posterior" } }, "revision-two", { actor: "owner", source: "manual" });
  const revised = (await service.transactionHistory("2026-10-01", "2026-10-31")).find(item => item.id === expense.value.id)!;
  assert.equal(revised.description, "Lunch"); assert.equal(revised.notes, "Revisão posterior");
  assert.deepEqual(revised.revisions.map(item => item.revisionNumber), [1, 2]);
  const matching = async (filter: Parameters<typeof service.transactionHistory>[2]) => (await service.transactionHistory("2026-10-01", "2026-10-31", filter)).map(item => item.id);
  assert.deepEqual(await matching({ search: " LÚNCH " }), [expense.value.id]);
  assert.deepEqual(await matching({ search: "revisao" }), [expense.value.id]);
  assert.deepEqual(await matching({ search: "inexistente" }), []);
  assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.expenseMinor, "3000");

  const reversed = await service.reverseTransaction({ transactionId: expense.value.id, occurredOn: "2026-10-27", reason: "Lançado em duplicidade" }, "reverse-expense", { actor: "owner", source: "manual" });
  assert.equal(reversed.value.reversal.relatedTransactionId, expense.value.id);
  assert.equal(await service.accountBalance(checking), 7_500n);
  assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.expenseMinor, "2500");
  await assert.rejects(() => service.reverseTransaction({ transactionId: expense.value.id, occurredOn: "2026-10-27", reason: "Duplo" }, "reverse-expense-again", { actor: "owner", source: "manual" }), { code: "CONFLICT" });

  const salary = await service.createIncome({ ...metadata, accountId: checking, amountMinor: "100", categoryId: incomeCategory }, "reversed-salary");
  await service.reverseTransaction({ transactionId: salary.value.id, occurredOn: "2026-10-27", reason: "Corrigindo valor", replacement: { kind: "income", ...metadata, accountId: checking, amountMinor: "80", categoryId: incomeCategory } }, "reverse-with-replacement", { actor: "owner", source: "manual" });
  assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.incomeMinor, "80");
});

test("relatório por categoria usa última revisão, estornos, reversões e compra parcelada uma vez", async () => {
  const service = new FinanceService(new MemoryRepository());
  const checking = await service.createAccount({ name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor: 100_000n, openingDate: "2026-01-01", institutionId: null }, "category-report-checking");
  const card = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "Europe/Warsaw", billingMode: "manual" } }, "category-report-card");
  const groceries = await service.createCategory({ name: "Mercado", type: "expense", parentId: null }, "category-report-groceries");
  const dining = await service.createCategory({ name: "Restaurante", type: "expense", parentId: null }, "category-report-dining");
  const salary = await service.createCategory({ name: "Salário", type: "income", parentId: null }, "category-report-salary");
  const expense = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "1000", paymentMethod: "debit", allocations: [{ categoryId: groceries, amountMinor: "1000" }] }, "category-report-expense");
  await service.correctTransaction({ transactionId: expense.value.id, reason: "Reclassificação", metadata: {}, allocations: [{ categoryId: dining, amountMinor: "1000" }] }, "category-report-revision", { actor: "owner", source: "manual" });
  await service.createRefund({ ...metadata, originalTransactionId: expense.value.id, amountMinor: "200", accountId: checking }, "category-report-refund");
  const reversed = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "300", paymentMethod: "cash", allocations: [{ categoryId: groceries, amountMinor: "300" }] }, "category-report-reversed");
  await service.reverseTransaction({ transactionId: reversed.value.id, occurredOn: "2026-10-27", reason: "Correção" }, "category-report-reversal", { actor: "owner", source: "manual" });
  await service.createIncome({ ...metadata, accountId: checking, amountMinor: "5000", categoryId: salary }, "category-report-income");
  await service.createCreditPurchase({ ...metadata, cardAccountId: card, totalAmountMinor: "900", installmentCount: 3, allocations: [{ categoryId: groceries, amountMinor: "900" }] }, "category-report-installment");
  const report = await service.categoryReport("2026-10-01", "2026-10-31");
  assert.deepEqual(report, [
    { currency: "BRL", categoryId: dining, categoryName: "Restaurante", incomeMinor: "0", expenseMinor: "800", netMinor: "-800" },
    { currency: "BRL", categoryId: salary, categoryName: "Salário", incomeMinor: "5000", expenseMinor: "0", netMinor: "5000" },
    { currency: "BRL", categoryId: groceries, categoryName: "Mercado", incomeMinor: "0", expenseMinor: "900", netMinor: "-900" },
  ]);
  assert.equal(categoryReportResponseSchema.safeParse({ ok: true, data: report }).success, true);
});

test("fechamento automático usa data local do cartão, faz catch-up e não cria movimentos", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  await assert.rejects(() => service.createAccount({ name: "Invalid zone", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "Mars/Phobos", billingMode: "automatic" } }, "invalid-zone-card"), { code: "VALIDATION_ERROR" });
  const makeCard = (name: string, billingTimezone: string, billingMode: "manual" | "automatic") => service.createAccount({ name, type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone, billingMode } }, `card-${name}`);
  const saoPaulo = await makeCard("SP", "America/Sao_Paulo", "automatic"), warsaw = await makeCard("Warsaw", "Europe/Warsaw", "automatic"), manual = await makeCard("Manual", "America/Sao_Paulo", "manual");
  const create = async (cardAccountId: string, closingOn: string) => service.createStatement({ cardAccountId, cycleStartOn: closingOn.slice(0, 7) + "-01", closingOn, dueOn: "2026-10-31" });
  const spDue = await create(saoPaulo, "2026-10-25"), warsawDue = await create(warsaw, "2026-10-26"), manualDue = await create(manual, "2026-10-25");
  const before = repository.entries.length;
  const result = await service.closeDueAutomaticStatements("2026-10-26T02:00:00.000Z");
  assert.equal(result.closedCount, 2);
  assert.equal(repository.statements.get(spDue.id)?.status, "closed");
  assert.equal(repository.statements.get(warsawDue.id)?.status, "closed");
  assert.equal(repository.statements.get(manualDue.id)?.status, "open");
  assert.equal(repository.entries.length, before);
  assert.equal((await service.closeDueAutomaticStatements("2026-10-26T02:00:00.000Z")).closedCount, 0);
});

test("reversões preservam conciliação de estornos, cartões e categorias", async () => {
  const service = new FinanceService(new MemoryRepository());
  const checking = await service.createAccount({ name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor: 10000n, openingDate: "2026-01-01", institutionId: null }, "guards-checking");
  const card = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "guards-card");
  const card2 = await service.createAccount({ name: "Card 2", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "guards-card-2");
  const expenseCategory = await service.createCategory({ name: "Expense", type: "expense", parentId: null }, "guards-expense-category");
  const incomeCategory = await service.createCategory({ name: "Income", type: "income", parentId: null }, "guards-income-category");
  const expense = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "1000", paymentMethod: "pix", allocations: [{ categoryId: expenseCategory, amountMinor: "1000" }] }, "guards-expense");
  await service.createRefund({ ...metadata, originalTransactionId: expense.value.id, amountMinor: "100", accountId: checking }, "guards-refund");
  await assert.rejects(() => service.reverseTransaction({ transactionId: expense.value.id, occurredOn: "2026-10-27", reason: "Invalid duplicate credit" }, "guards-refund-reverse", { actor: "owner", source: "manual" }), { code: "CONFLICT" });
  await assert.rejects(() => service.correctTransaction({ transactionId: expense.value.id, reason: "Reallocate", metadata: {}, allocations: [{ categoryId: expenseCategory, amountMinor: "1000" }] }, "guards-refund-reclassify", { actor: "owner", source: "manual" }), { code: "CONFLICT" });

  const reversed = await service.createExpense({ ...metadata, accountId: checking, amountMinor: "200", paymentMethod: "cash", allocations: [{ categoryId: expenseCategory, amountMinor: "200" }] }, "guards-reversed-expense");
  await service.reverseTransaction({ transactionId: reversed.value.id, occurredOn: "2026-10-27", reason: "Void" }, "guards-reversal", { actor: "owner", source: "manual" });
  await assert.rejects(() => service.createRefund({ ...metadata, originalTransactionId: reversed.value.id, amountMinor: "100", accountId: checking }, "guards-refund-reversed"), { code: "INVALID_REFUND" });

  const statement = await service.createStatement({ cardAccountId: card, cycleStartOn: "2026-10-01", closingOn: "2026-10-20", dueOn: "2026-10-28" });
  const cashback = await service.createCashback({ ...metadata, accountId: card, amountMinor: "50", categoryId: incomeCategory, cardStatementId: statement.id }, "guards-card-cashback");
  await assert.rejects(() => service.reverseTransaction({ transactionId: cashback.value.id, occurredOn: "2026-10-27", reason: "Reverse card credit" }, "guards-card-cashback-reverse", { actor: "owner", source: "manual" }), { code: "CONFLICT" });
  const cardTransfer = await service.createTransfer({ ...metadata, fromAccountId: card, toAccountId: card2, amountMinor: "25" }, "guards-card-transfer");
  await assert.rejects(() => service.reverseTransaction({ transactionId: cardTransfer.value.id, occurredOn: "2026-10-27", reason: "Reverse card transfer" }, "guards-card-transfer-reverse", { actor: "owner", source: "manual" }), { code: "CONFLICT" });
  const cardPurchase = await service.createCreditPurchase({ ...metadata, cardAccountId: card, totalAmountMinor: "100", installmentCount: 1, allocations: [{ categoryId: expenseCategory, amountMinor: "100" }] }, "guards-card-purchase");
  await assert.rejects(() => service.reverseTransaction({ transactionId: cardPurchase.value.transaction.id, occurredOn: "2026-10-27", reason: "Reverse card purchase" }, "guards-card-purchase-reverse", { actor: "owner", source: "manual" }), { code: "CONFLICT" });
});

test("reembolso de cartão usa data postada e alocações efetivas também no preview", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const card = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "refund-card");
  const categoryA = await service.createCategory({ name: "A", type: "expense", parentId: null }, "refund-cat-a");
  const categoryB = await service.createCategory({ name: "B", type: "expense", parentId: null }, "refund-cat-b");
  const purchase = await service.createCreditPurchase({ ...metadata, occurredOn: "2026-10-19", cardAccountId: card, totalAmountMinor: "10000", installmentCount: 1, allocations: [{ categoryId: categoryA, amountMinor: "10000" }] }, "refund-purchase");
  await service.correctTransaction({ transactionId: purchase.value.transaction.id, reason: "Categoria corrigida", metadata: {}, allocations: [{ categoryId: categoryB, amountMinor: "10000" }] }, "refund-correction", { actor: "owner", source: "manual" });
  const preview = await service.previewTransaction({ ...metadata, occurredOn: "2026-10-19", postedOn: "2026-10-21", operation: "refund", originalTransactionId: purchase.value.transaction.id, amountMinor: "2000", accountId: card });
  assert.deepEqual(preview.allocations, [{ categoryId: categoryB, amountMinor: "2000" }]);
  assert.equal(preview.statementId, undefined);
  assert.deepEqual(preview.statementPlan, { cycleStartOn: "2026-10-20", closingOn: "2026-11-20", dueOn: "2026-11-28" });
  const refund = await service.createRefund({ ...metadata, occurredOn: "2026-10-19", postedOn: "2026-10-21", originalTransactionId: purchase.value.transaction.id, amountMinor: "2000", accountId: card }, "refund-commit");
  const detail = await service.statementDetail(preview.statementId ?? [...repository.statements.values()].find(item => item.closingOn === "2026-11-20")!.id);
  assert.equal(detail.items.find(item => item.sourceTransactionId === refund.value.id)?.amountMinor, -2000n);
  assert.deepEqual((await service.transactionHistory("2026-10-01", "2026-10-31")).find(item => item.id === refund.value.id)?.allocations.map(item => [item.categoryId, item.amountMinor]), [[categoryB, 2000n]]);
  const byCategory = async (categoryId: string) => (await service.transactionHistory("2026-10-01", "2026-10-31", { categoryId })).map(item => item.id);
  assert.equal((await byCategory(categoryA)).includes(purchase.value.transaction.id), false);
  assert.equal((await byCategory(categoryB)).includes(purchase.value.transaction.id), true);
});


test("monthly series preserves ISO years below 100 and the final supported year", async () => {
  const service = new FinanceService(new MemoryRepository());
  const ancient = await service.monthlySeries("0001-01-15", "0001-02-10");
  assert.deepEqual(ancient.map(row => [row.from, row.to]), [["0001-01-15", "0001-01-31"], ["0001-02-01", "0001-02-10"]]);
  const final = await service.monthlySeries("9999-12-01", "9999-12-31");
  assert.equal(final.length, 1);
  assert.equal(final[0]?.to, "9999-12-31");
});

test("financial series counts both sides of the cycle boundary once and loads one snapshot", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const accountId = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2027-12-01", institutionId: null }, "cycle-account");
  await service.createIncome({ ...metadata, accountId, occurredOn: "2028-02-28", amountMinor: "100", categoryId: null }, "cycle-last-day");
  await service.createIncome({ ...metadata, accountId, occurredOn: "2028-02-29", amountMinor: "200", categoryId: null }, "cycle-first-day");
  const loads = repository.reportingLoadCount;
  const series = await service.monthlySeries("2027-12-31", "2028-03-30", 31);
  assert.deepEqual(series.map(row => [row.from, row.to, row.incomeMinorByCurrency.BRL ?? "0"]), [
    ["2027-12-31", "2028-01-30", "0"],
    ["2028-01-31", "2028-02-28", "100"],
    ["2028-02-29", "2028-03-30", "200"],
  ]);
  assert.equal(repository.reportingLoadCount, loads + 1);
});

test("ajuste de fatura reconhece somente a diferença como despesa e dívida, sem parcelas futuras", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const categoryId = await service.createCategory({ name: "Ajuste de fatura", type: "expense", parentId: null }, "adjust-category");
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: -80000n, openingDate: "2026-10-01", institutionId: null, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "adjust-card");
  const [openingStatement] = (await service.statementForecast("2026-10-01", "2026-10-31")).BRL;
  assert.equal(openingStatement.billedMinor, "80000");
  assert.deepEqual((await service.statementDetail(openingStatement.statementId)).items, []);
  assert.equal(await service.accountBalance(card), -80000n);
  const statement = await service.createStatement({ cardAccountId: card, cycleStartOn: "2026-10-20", closingOn: "2026-11-20", dueOn: "2026-11-28" });
  const input = { ...metadata, cardAccountId: card, statementId: statement.id, amountMinor: "30000", confirmsUnrecordedDebt: true as const };
  const preview = await service.previewTransaction({ ...input, operation: "statement_adjustment" });
  assert.deepEqual(preview.allocations, [{ categoryId, amountMinor: "-30000" }]);
  assert.equal(repository.entries.length, 0);
  const created = await service.createStatementAdjustment(input, "adjust-once");
  assert.equal((await service.createStatementAdjustment(input, "adjust-once")).replayed, true);
  assert.equal(repository.entries.length, 1);
  assert.equal(repository.entries[0]!.amountMinor, -30000n);
  assert.equal(repository.items.length, 1);
  assert.equal(repository.items[0]!.itemType, "adjustment");
  assert.equal(repository.items[0]!.installmentPlanId, null);
  assert.equal(repository.plans.size, 0);
  assert.equal(repository.allocations[0]!.categoryId, categoryId);
  assert.equal((await service.statementDetail(statement.id)).billedMinor, 30000n);
  assert.equal(await service.accountBalance(card), -110000n);
  const report = await service.categoryReport("2026-10-01", "2026-10-31");
  assert.equal(report.find(row => row.categoryId === categoryId)?.expenseMinor, "30000");
  assert.equal(created.value.kind, "expense");
  await assert.rejects(service.createStatementAdjustment({ ...input, amountMinor: "31000" }, "adjust-once"), { code: "IDEMPOTENCY_CONFLICT" });
  for (const amountMinor of ["0", "-1", "9223372036854775808"]) await assert.rejects(service.createStatementAdjustment({ ...input, amountMinor }, `invalid-${amountMinor}`), { code: "VALIDATION_ERROR" });
  await assert.rejects(service.createStatementAdjustment({ ...input, occurredOn: "2026-09-30" }, "adjust-before-opening"), { code: "VALIDATION_ERROR" });
  repository.categories.get(categoryId)!.isArchived = true;
  await assert.rejects(service.createStatementAdjustment(input, "adjust-archived"), { code: "CONFLICT" });
  repository.categories.get(categoryId)!.isArchived = false;
  await service.closeStatement(statement.id, "adjust-close");
  await assert.rejects(service.previewTransaction({ ...input, operation: "statement_adjustment" }), { code: "CONFLICT" });
  await assert.rejects(service.createStatementAdjustment(input, "adjust-closed"), { code: "CONFLICT" });
  assert.equal(repository.entries.length, 1);
});

test("opening balance correction changes signed debt without entries and rejects stale corrections", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const accountId = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 4500n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "opening-create");
  const input = { accountId, expectedOpeningBalanceMinor: "4500", openingBalanceMinor: "-4500", reason: "Dívida cadastrada com sinal incorreto" };
  assert.equal(await service.correctOpeningBalance(input, "opening-fix"), accountId);
  assert.equal(await service.correctOpeningBalance(input, "opening-fix"), accountId);
  assert.equal(await service.accountBalance(accountId), -4500n);
  assert.equal(await service.accountBalance(accountId, "2025-12-31"), 0n);
  assert.equal((await service.listAccounts())[0].availableCreditMinor, 95500n);
  assert.equal(repository.entries.length, 0);
  await assert.rejects(service.correctOpeningBalance(input, "opening-stale"), { code: "CONFLICT" });
  await assert.rejects(service.correctOpeningBalance({ ...input, openingBalanceMinor: "0" }, "opening-fix"), { code: "IDEMPOTENCY_CONFLICT" });
  await assert.rejects(service.correctOpeningBalance({ ...input, reason: " " }, "opening-no-reason"), { code: "VALIDATION_ERROR" });
});

test("gastos por conta usam o vínculo atual do cartão e o consolidado conta cada compra uma vez", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Mesmo banco" }, "spending-bank");
  const common = { currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId };
  const bankA = await service.createAccount({ ...common, name: "Conta A", type: "checking" }, "spending-account-a");
  const bankB = await service.createAccount({ ...common, name: "Conta B", type: "savings" }, "spending-account-b");
  const cardSettings = { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" as const };
  const cardA = await service.createAccount({ ...common, name: "Cartão A", type: "credit_card", cardSettings: { ...cardSettings, reportingAccountId: bankA } }, "spending-card-a");
  const cardB = await service.createAccount({ ...common, name: "Cartão B", type: "credit_card", cardSettings: { ...cardSettings, reportingAccountId: bankB } }, "spending-card-b");
  const unlinkedCard = await service.createAccount({ ...common, name: "Cartão avulso", type: "credit_card", cardSettings }, "spending-card-unlinked");
  const categoryId = await service.createCategory({ name: "Mercado", type: "expense", parentId: null }, "spending-category");
  const buy = (cardAccountId: string, amountMinor: string) => service.createCreditPurchase({
    ...metadata, occurredOn: "2026-10-10", cardAccountId, totalAmountMinor: amountMinor, installmentCount: 3,
    allocations: [{ categoryId, amountMinor }],
  }, `spending-purchase-${cardAccountId}`);
  const purchase = await buy(cardA, "900");
  await buy(cardB, "600");
  await buy(unlinkedCard, "300");
  const statementId = purchase.value.items[0]!.statementId;
  await service.closeStatement(statementId, "spending-close");
  await service.payStatement({ ...metadata, statementId, fromAccountId: bankB, amountMinor: "100" }, "spending-pay");
  await service.createRefund({ ...metadata, originalTransactionId: purchase.value.transaction.id, accountId: cardA, amountMinor: "100" }, "spending-refund");
  for (const [paymentMethod, amountMinor] of [["debit", "200"], ["pix", "300"], ["cash", "50"]] as const) {
    await service.createExpense({ ...metadata, accountId: bankA, amountMinor, paymentMethod, allocations: [{ categoryId, amountMinor }] }, `spending-${paymentMethod}`);
  }
  const report = (accountId?: string) => service.spendingReport("2026-10-01", "2026-10-31", accountId);
  assert.deepEqual(await report(bankA), {
    categories: [{ categoryId, categoryName: "Mercado", amountMinor: "1350" }],
    paymentMethods: [{ method: "credit", amountMinor: "900" }, { method: "debit", amountMinor: "200" }, { method: "pix", amountMinor: "300" }, { method: "other", amountMinor: "50" }],
  });
  assert.deepEqual((await report(bankB)).paymentMethods, [{ method: "credit", amountMinor: "600" }]);
  const consolidated = await report();
  assert.equal(consolidated.categories[0]?.amountMinor, "2250");
  assert.equal(consolidated.paymentMethods[0]?.amountMinor, "1800");
  await assert.rejects(() => service.configureCard({ ...cardSettings, accountId: cardA, reportingAccountId: cardB }, "spending-invalid-link"), { code: "INVALID_ACCOUNT_TYPE" });
  await service.configureCard({ ...cardSettings, accountId: cardA }, "spending-legacy-settings");
  assert.equal((await service.cardSettings(cardA)).reportingAccountId, bankA);
  await service.configureCard({ ...cardSettings, accountId: cardA, reportingAccountId: bankB }, "spending-relink");
  assert.equal((await report(bankA)).categories[0]?.amountMinor, "550");
  assert.equal((await report(bankB)).categories[0]?.amountMinor, "1400");
  await service.configureCard({ ...cardSettings, accountId: cardA, reportingAccountId: null }, "spending-unlink");
  assert.equal((await report(bankB)).categories[0]?.amountMinor, "600");
  assert.deepEqual(await report(), consolidated);
});

test("caixa, abertura e transferências de corretoras reconciliam sem afetar o fluxo econômico", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Instituição" }, "investment-institution");
  const base = { institutionId, currency: "BRL", openingDate: "2026-10-01" };
  const bank = await service.createAccount({ ...base, name: "Corrente", type: "checking", openingBalanceMinor: 10000n }, "investment-bank");
  const first = { ...base, name: "Corretora A", type: "investment" as const, openingBalanceMinor: 500n, openingInvestments: { fixed_income: "100000" } };
  const brokerA = await service.createAccount(first, "investment-a");
  assert.equal(await service.createAccount(first, "investment-a"), brokerA);
  const brokerB = await service.createAccount({ ...first, name: "Corretora B", openingDate: "2026-10-02", openingBalanceMinor: 0n, openingInvestments: { fixed_income: "200000", stocks: "10000" } }, "investment-b");
  await assert.rejects(service.createAccount({ ...first, type: "checking" }, "wrong-account-type"), { code: "VALIDATION_ERROR" });
  await assert.rejects(service.createAccount({ ...first, openingInvestments: { fixed_income: "0" } }, "bad-opening-value"), { code: "VALIDATION_ERROR" });
  await assert.rejects(service.createAccount({ ...first, institutionId: null }, "missing-broker-institution"), { code: "VALIDATION_ERROR" });

  const contribution = { ...metadata, fromAccountId: bank, toAccountId: brokerA, amountMinor: "3000" };
  const transfer = await service.createTransfer(contribution, "investment-contribution");
  assert.equal((await service.createTransfer(contribution, "investment-contribution")).replayed, true);
  await assert.rejects(service.createTransfer({ ...contribution, amountMinor: "3001" }, "investment-contribution"), { code: "IDEMPOTENCY_CONFLICT" });
  const internal = await service.createTransfer({ ...metadata, fromAccountId: brokerA, toAccountId: brokerB, amountMinor: "1000" }, "investment-internal");
  const returned = await service.createTransfer({ ...metadata, fromAccountId: brokerB, toAccountId: bank, amountMinor: "600" }, "investment-return");
  const from = "2026-10-01", to = "2026-10-31";
  const report = await service.monthlySummary(from, to);
  assert.deepEqual(report.balancesByCurrency, { BRL: "10500" });
  assert.deepEqual(report.incomeMinorByCurrency, {});
  assert.deepEqual(report.expenseMinorByCurrency, {});
  assert.equal(report.investments?.bankCashMinor, "7600");
  assert.deepEqual(report.investments?.consolidated, {
    activity: null, cashMinor: "2900", contributionCount: 1, contributionMinor: "3000", cashReturnCount: 1, cashReturnMinor: "600",
    openingByCategory: { fixed_income: "300000", stocks: "10000" },
  });
  assert.deepEqual(report.investments?.accounts.find(account => account.accountId === brokerB), {
    referenceOn: "2026-10-02", portfolio: {
      incomplete: false, liquidity: [],
      strategic: { amountMinor: "210000", gainMinor: null, byCategory: { fixed_income: "200000", stocks: "10000" } },
      reserve: { amountMinor: "0", gainMinor: "0", byCategory: {} },
    },
    accountId: brokerB, name: "Corretora B", openingDate: "2026-10-02", cashMinor: "400", contributionCount: 0,
    activity: null, contributionMinor: "0", cashReturnCount: 1, cashReturnMinor: "600", openingByCategory: { fixed_income: "200000", stocks: "10000" },
  });
  assert.equal((await service.monthlySummary(from, "2026-10-24")).investments?.consolidated.cashMinor, "500");
  assert.equal((await service.monthlySummary("2026-10-26", to)).investments?.consolidated.contributionCount, 0);
  const flows = new Map((await service.transactionHistory(from, to)).map(item => [item.id, item.investmentFlow]));
  assert.deepEqual(flows, new Map([
    [transfer.value.id, "contribution"], [internal.value.id, undefined], [returned.value.id, "cash_return"],
  ]));

  await service.reverseTransaction({
    transactionId: transfer.value.id, occurredOn: "2026-10-26", reason: "Valor incorreto",
    replacement: { ...contribution, amountMinor: "2800", kind: "transfer" },
  }, "investment-correction", { actor: "owner", source: "manual" });
  const corrected = await service.monthlySummary(from, to);
  assert.equal(corrected.investments?.consolidated.contributionCount, 1);
  assert.equal(corrected.investments?.consolidated.contributionMinor, "2800");
  assert.equal(corrected.investments?.consolidated.cashMinor, "2700");
  assert.deepEqual(corrected.balancesByCurrency, { BRL: "10500" });
});

test("posições comparam valores conhecidos, preservam revisões e não movimentam caixa", async () => {
  const repository = new MemoryRepository();
  const service = new FinanceService(repository);
  const institutionId = await service.createInstitution({ name: "Corretora" }, "position-institution");
  const account = { institutionId, name: "Investimentos", currency: "BRL", openingDate: "2026-01-01", openingBalanceMinor: 800n };
  const bankId = await service.createAccount({ ...account, type: "checking" }, "position-bank");
  const accountId = await service.createAccount({ ...account, type: "investment", openingInvestments: { stocks: "3000" } }, "position-account");
  const input = { accountId, referenceOn: "2026-02-01", cashMinor: "200", byCategory: { stocks: "0", crypto: "800" } };
  const positionId = await service.recordInvestmentPosition(input, "position-one", "manual");
  assert.equal(await service.recordInvestmentPosition(input, "position-one", "manual"), positionId);
  await assert.rejects(service.recordInvestmentPosition({ ...input, cashMinor: "3" }, "position-one", "manual"), { code: "IDEMPOTENCY_CONFLICT" });
  await assert.rejects(service.recordInvestmentPosition(input, "position-duplicate", "manual"), { code: "CONFLICT" });
  await assert.rejects(service.recordInvestmentPosition({ ...input, accountId: bankId }, "position-bank-reject", "manual"), { code: "INVALID_ACCOUNT_TYPE" });
  await assert.rejects(service.recordInvestmentPosition({ ...input, referenceOn: "2025-12-31" }, "position-before", "manual"), { code: "VALIDATION_ERROR" });
  await assert.rejects(service.recordInvestmentPosition({ ...input, referenceOn: "9999-12-31" }, "position-future", "manual"), { code: "VALIDATION_ERROR" });
  await assert.rejects(service.recordInvestmentPosition({ ...input, byCategory: { stocks: "-1" } }, "position-negative", "manual"), { code: "VALIDATION_ERROR" });

  const [partial, opening] = await service.investmentPositionHistory(accountId);
  assert.equal(opening.source, "opening");
  assert.equal(partial.previousOn, opening.referenceOn);
  assert.equal(partial.totalMinor, null);
  assert.deepEqual(partial.changeByCategory, { stocks: "-3000" });
  assert.deepEqual(partial.sharesInTenthsOfPercent, { stocks: 0, crypto: 1000 });

  const correction = { ...input, replacesId: positionId, byCategory: { stocks: "200", crypto: "800", fixed_income: "0", real_estate_funds: "0" } };
  const correctionId = await service.recordInvestmentPosition({
    ...correction, accountId: accountId.toUpperCase(), replacesId: positionId.toUpperCase(),
  }, "position-correction", "hermes");
  assert.equal(await service.recordInvestmentPosition(correction, "position-correction", "hermes"), correctionId);
  await assert.rejects(service.recordInvestmentPosition(correction, "position-stale", "manual"), { code: "CONFLICT" });
  const [complete] = await service.investmentPositionHistory(accountId);
  assert.equal(complete.replacesId, positionId);
  assert.equal(complete.source, "hermes");
  assert.equal(complete.totalMinor, "1200");
  assert.deepEqual(complete.sharesInTenthsOfPercent, { stocks: 200, crypto: 800, fixed_income: 0, real_estate_funds: 0 });
  assert.equal(repository.positions.length, 2);
  assert.equal((await service.listAccounts()).find(item => item.id === accountId)?.balanceMinor, 800n);
  assert.equal(repository.transactions.size, 0);
});

test("reserva é informada à parte, mantém a classe, preserva patrimônio e usa despesas essenciais fechadas", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Banco" }, "institution");
  const account = { institutionId, name: "Conta", currency: "BRL", openingDate: "2025-01-01" };
  const bank = await service.createAccount({ ...account, type: "checking", openingBalanceMinor: 6000000n }, "bank");
  const accountId = await service.createAccount({ ...account, type: "investment", openingBalanceMinor: 10000000n }, "broker");
  const categoryId = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "essential");
  const settings = { version: null, goalMinor: "4000000", essentialCategoryIds: [categoryId] };
  const version = await service.configureReserve(settings, "goal", "hermes");
  assert.equal(await service.configureReserve(settings, "goal", "hermes"), version);
  await assert.rejects(service.configureReserve(settings, "stale", "manual"), { code: "CONFLICT" });
  const other = await service.createCategory({ name: "Lazer", type: "expense", parentId: null }, "other");
  for (const occurredOn of ["2025-06-30", "2025-07-01", "2025-09-01", "2025-11-15", "2025-12-31", "2026-01-01"]) {
    await service.createExpense({ ...metadata, occurredOn, accountId: bank, amountMinor: "1000000", paymentMethod: "pix",
      allocations: [{ categoryId: occurredOn === "2025-11-15" ? other : categoryId, amountMinor: "1000000" }] }, occurredOn);
  }
  const input = { accountId, referenceOn: "2026-01-01", cashMinor: "0",
    byCategory: { stocks: "3500000", fixed_income: "6500000", crypto: "0", real_estate_funds: "0" } };
  const replacesId = await service.recordInvestmentPosition(input, "original", "manual");
  const report = async () => monthlySummarySchema.parse(await service.monthlySummary("2026-01-01", "2026-01-31")).investments!;
  assert.equal((await report()).financialWealthMinor, "10000000");
  await assert.rejects(service.recordInvestmentPosition({ ...input, replacesId, purpose: { reserveByCategory: { stocks: "-1" } } }, "invalid", "manual"), { code: "VALIDATION_ERROR" });
  await service.recordInvestmentPosition({ ...input, replacesId, byCategory: { ...input.byCategory, fixed_income: "3500000" }, purpose: { reserveByCategory: { fixed_income: "3000000" },
    liquidity: { fixed_income: "diária" }, reserveNetPrincipalMinor: "2999900", strategicNetPrincipalMinor: "7000200" } }, "classify", "hermes");
  const result = await report();
  assert.equal(result.financialWealthMinor, "10000000");
  assert.equal(result.portfolio.strategic.amountMinor, "7000000");
  assert.equal(result.portfolio.strategic.byCategory.fixed_income, "3500000");
  assert.equal(result.portfolio.reserve.byCategory.fixed_income, "3000000");
  assert.equal((await service.investmentPositionHistory(accountId))[0].totalMinor, "10000000");
  assert.equal(result.portfolio.strategic.gainMinor, "-200");
  assert.equal(result.portfolio.reserve.gainMinor, "100");
  assert.equal(result.portfolio.liquidity[0].terms, "diária");
  assert.equal(result.reserve.progressBasisPoints, "7500");
  assert.equal(result.reserve.expensesFrom, "2025-07-01");
  assert.equal(result.reserve.expensesBefore, "2026-01-01");
  assert.equal(result.reserve.monthlyEssentialMinor, "500000");
  assert.equal(result.reserve.coverageHundredths, "600");
  await assert.rejects(service.configureReserve({ ...settings, version, goalMonths: 3 }, "both", "hermes"), { code: "VALIDATION_ERROR" });
  const dynamic = { ...settings, version, goalMinor: null, goalMonths: 3 };
  await service.configureReserve(dynamic, "months", "manual");
  assert.equal((await report()).reserve.targetMinor, "1500000");
  assert.equal((await report()).reserve.progressBasisPoints, "20000");
  assert.equal((await service.monthlySummary("2025-01-01", "2025-01-31")).investments?.reserve.targetMinor, null);
  await assert.rejects(service.reclassifyInvestmentPosition({ accountId, referenceOn: input.referenceOn, expectedPositionId: result.accounts[0].positionId!,
    category: "stocks", amountMinor: "1", fromPurpose: "strategic", toPurpose: "reserve" }, "principal", "manual"), { code: "CONFLICT" });
  await assert.rejects(service.recordInvestmentPosition({ ...input, referenceOn: "2026-01-02" }, "omit", "manual"), { code: "VALIDATION_ERROR" });
  await service.recordInvestmentPosition({ ...input, referenceOn: "2026-02-01", purpose: { reserveByCategory: {} } }, "clear", "manual");
  assert.equal((await report()).portfolio.reserve.amountMinor, "3000000");
  assert.equal((await service.monthlySummary("2026-02-01", "2026-02-28")).investments?.portfolio.reserve.amountMinor, "0");
  assert.equal((await service.investmentPositionHistory(accountId))[1].sharesInTenthsOfPercent.stocks, 500);
});

test("reclassificação da abertura preserva o patrimônio por classe sem completar extratos parciais", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Corretora" }, "broker");
  const referenceOn = "2025-01-01";
  const accountId = await service.createAccount({ institutionId, name: "Carteira", currency: "BRL", type: "investment",
    openingDate: referenceOn, openingBalanceMinor: 0n, openingInvestments: { fixed_income: "3000000" } }, "account");
  const summary = async () => (await service.monthlySummary(referenceOn, "2025-01-31")).investments!;
  const history = async () => (await service.investmentPositionHistory(accountId))[0];
  assert.equal((await history()).totalMinor, "3000000");
  const input = { accountId, referenceOn, cashMinor: "0", byCategory: { fixed_income: "2000000" },
    purpose: { reserveByCategory: { fixed_income: "1000000" } } };
  const replacesId = await service.recordInvestmentPosition(input, "split", "manual");
  assert.equal((await summary()).financialWealthMinor, "3000000");
  assert.equal((await history()).totalMinor, "3000000");
  assert.equal((await history()).sharesInTenthsOfPercent.fixed_income, 1000);
  await service.recordInvestmentPosition({ ...input, replacesId, byCategory: { stocks: "2000000" } }, "partial", "hermes");
  assert.equal((await summary()).financialWealthMinor, null);
  assert.equal((await history()).totalMinor, null);
  assert.equal((await summary()).portfolio.incomplete, true);
});

test("corretora só com cripto participa da distribuição consolidada sem preencher outras classes", async () => {
  const service = new FinanceService(new MemoryRepository());
  const referenceOn = "2025-01-16";
  async function record(name: string, byCategory: Record<string, string>, cashMinor: string) {
    const institutionId = await service.createInstitution({ name }, name);
    const accountId = await service.createAccount({ institutionId, name, currency: "BRL", type: "investment",
      openingDate: "2025-01-01", openingBalanceMinor: 0n }, name + "-account");
    await service.recordInvestmentPosition({ accountId, referenceOn, byCategory, cashMinor }, name + "-position", "hermes");
    return accountId;
  }
  await record("Rico", { stocks: "399485", fixed_income: "2206029", real_estate_funds: "2193878", crypto: "0" }, "47675");
  const accountId = await record("Mercado Bitcoin", { crypto: "317599" }, "0");
  const [position] = await service.investmentPositionHistory(accountId);
  assert.deepEqual(position.sharesInTenthsOfPercent, { crypto: 1000 });
  assert.equal(position.totalMinor, null);
  const summary = (await service.monthlySummary("2025-01-01", "2025-01-31")).investments!;
  assert.equal(summary.portfolio.strategic.amountMinor, "5116991");
  assert.equal(summary.portfolio.strategic.byCategory.crypto, "317599");
  assert.equal(summary.financialWealthMinor, null);
  assert.equal(summary.knownFinancialWealthMinor, "5164666");
  assert.equal(position.knownTotalMinor, "317599");
});

test("reserva sem corretora permite consultar a versão e atualizar a meta", async () => {
  const service = new FinanceService(new MemoryRepository());
  const settings = { goalMinor: "50000", essentialCategoryIds: [], version: null };
  const version = await service.configureReserve(settings, "first", "hermes");
  const summary = async () => monthlySummarySchema.parse(await service.monthlySummary("2025-01-01", "2025-01-31")).investments!;
  const current = await summary();
  assert.deepEqual(current.accounts, []);
  assert.deepEqual(current.reserve.settings, { ...settings, version });
  await service.configureReserve({ ...current.reserve.settings, goalMinor: "70000" }, "next", "hermes");
  assert.equal((await summary()).reserve.settings.goalMinor, "70000");
});

test("transferir 5000, comprar 4895 em FII e devolver 105 não gera rendimento", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Corretora" }, "broker");
  const on = "2025-01-10";
  const base = { institutionId, currency: "BRL", openingDate: "2025-01-01" };
  const bankId = await service.createAccount({ ...base, name: "Banco", type: "checking", openingBalanceMinor: 500000n }, "bank");
  const accountId = await service.createAccount({ ...base, name: "Carteira", type: "investment", openingBalanceMinor: 0n }, "account");
  const transfer = await service.createTransfer({ ...metadata, occurredOn: on, fromAccountId: bankId, toAccountId: accountId, amountMinor: "500000" }, "transfer");
  const summary = async () => monthlySummarySchema.parse(await service.monthlySummary(on, on));
  assert.equal((await summary()).investments?.consolidated.activity, null);
  const assetId = await service.createInvestmentAsset({ name: "Fundo", type: "FII", category: "real_estate_funds" }, "asset", "manual");
  const buy = { accountId, on, reference: "Nota", version: 0, action: { kind: "buy" as const, assetId, transferId: transfer.value.id,
    purpose: "strategic" as const, contractedOn: on, quantity: "50", amountMinor: "489500", feeMinor: "0", liquidity: "D+2", immediate: false } };
  const lot = await service.recordLot(buy, "buy", "hermes");
  assert.equal(await service.recordLot(buy, "buy", "hermes"), lot);
  const investments = (await summary()).investments!;
  assert.equal(investments.consolidated.cashMinor, "10500");
  assert.equal(investments.consolidated.contributionMinor, "500000");
  assert.deepEqual(investments.consolidated.activity, { purchasesMinor: "489500", exitsMinor: "0", incomeMinor: "0", realizedMinor: "0" });
  assert.deepEqual(investments.accounts[0].activity, investments.consolidated.activity);
  await service.createTransfer({ ...metadata, occurredOn: on, fromAccountId: accountId, toAccountId: bankId, amountMinor: "10500" }, "return");
  const after = await summary();
  assert.equal(after.investments?.consolidated.cashMinor, "0");
  assert.equal(after.investments?.consolidated.cashReturnMinor, "10500");
  assert.deepEqual(after.investments?.consolidated.activity, investments.consolidated.activity);
  assert.deepEqual(after.incomeMinorByCurrency, {});
  assert.deepEqual(after.expenseMinorByCurrency, {});
  assert.equal((await service.monthlySummary("2025-01-11", "2025-01-31")).investments?.consolidated.activity, null);
});

test("lotes preservam contrato, cotação, caixa, custo e resultado de venda parcial", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Custódia" }, "custody");
  const issuerId = await service.createInstitution({ name: "Emissor" }, "issuer");
  const base = { institutionId, name: "Conta", currency: "BRL", openingDate: "2025-01-01" };
  const bankId = await service.createAccount({ ...base, type: "checking", openingBalanceMinor: 2000000n }, "bank");
  const accountId = await service.createAccount({ ...base, type: "investment", openingBalanceMinor: 0n }, "broker");
  const assetId = await service.createInvestmentAsset({ name: "CDB", issuerId, type: "CDB", category: "fixed_income" }, "asset", "manual");
  const on = "2025-01-10";
  const command = { accountId, on, reference: "Extrato", version: 0 };
  const action = { kind: "buy" as const, assetId, bankId, purpose: "strategic" as const, contractedOn: on, quantity: "10",
    amountMinor: "1000000", feeMinor: "0", unitPrice: "1000", liquidity: "No vencimento", immediate: false,
    terms: { mode: "ipca_plus" as const, rate: "7", startsOn: on, maturityOn: "2030-01-10", convention: "252", payments: "Vencimento" } };
  const buy = { ...command, action };
  assert.equal((await service.previewLot(buy)).cashMinor, "-1000000");
  assert.equal(await service.accountBalance(bankId), 2000000n);
  const lotId = await service.recordLot(buy, "purchase", "manual");
  assert.equal(await service.recordLot(buy, "purchase", "manual"), lotId);
  await assert.rejects(service.reclassifyInvestmentPosition({ accountId, referenceOn: base.openingDate, expectedPositionId: null,
    category: "fixed_income", amountMinor: "1", fromPurpose: "strategic", toPurpose: "reserve" }, "locked", "manual"), { code: "CONFLICT" });
  assert.equal(await service.accountBalance(bankId), 1000000n);
  assert.equal(await service.accountBalance(accountId), 0n);
  const report = async () => monthlySummarySchema.parse(await service.monthlySummary("2025-01-01", "2025-03-31"));
  assert.deepEqual((await report()).expenseMinorByCurrency, {});
  assert.equal((await report()).investments?.financialWealthMinor, "2000000");
  const valuation = { kind: "valuation" as const, basis: "market" as const, rate: "7.15", unitPrice: "1020",
    net: false, executable: false, lotId, useForWealth: false };
  await service.recordLot({ ...command, version: 1, action: valuation }, "quote", "hermes");
  assert.equal((await report()).investments?.financialWealthMinor, "2000000");
  await service.recordLot({ ...command, version: 2, action: { ...valuation, useForWealth: true } }, "mark", "manual");
  assert.equal((await report()).investments?.financialWealthMinor, "2020000");
  const sale = { ...command, version: 3, action: { kind: "exit" as const, reason: "sale" as const, grossMinor: "406000",
    taxMinor: "500", feeMinor: "1000", tradedOn: on, lots: [{ lotId, quantity: "4", grossMinor: "406000" }] } };
  const effect = await service.previewLot(sale);
  assert.equal(effect.realizedMinor, "4500");
  assert.equal(effect.releasedMinor, "400000");
  await service.recordLot(sale, "sale", "manual");
  await assert.rejects(service.recordLot(sale, "stale", "manual"), { code: "CONFLICT" });
  const [lot] = (await service.investmentLots(accountId)).lots;
  assert.equal(lot.quantity, "6");
  assert.equal(lot.terms?.rate, "7");
  assert.equal(lot.market?.rate, "7.15");
  assert.equal(lot.market?.valueMinor, "612000");
  assert.equal(lot.costMinor, "600000");
  assert.equal(await service.accountBalance(accountId), 404500n);
  assert.equal((await report()).investments?.financialWealthMinor, "2016500");
  await service.recordLot({ ...command, version: 4, action: { kind: "reclassify", lotId, quantity: "2", purpose: "reserve" } }, "split", "manual");
  assert.equal((await report()).investments?.portfolio.reserve.amountMinor, "204000");
  assert.equal((await report()).investments?.financialWealthMinor, "2016500");
  assert.deepEqual((await report()).investments?.consolidated.activity,
    { purchasesMinor: "1000000", exitsMinor: "404500", incomeMinor: "0", realizedMinor: "4500" });
  const next = { ...command, version: 5, action: { ...action, terms: { ...action.terms, rate: "7.15" } } };
  await service.recordLot(next, "purchase-2", "manual");
  assert.equal((await service.investmentLots(accountId)).lots[2].terms?.rate, "7.15");
  await service.recordLot({ ...command, version: 6, action: { kind: "terms", lotId, reason: "Correção do extrato",
    terms: { ...action.terms, rate: "7.1" }, liquidity: action.liquidity, immediate: false } }, "terms", "manual");
  const book = lotBookSchema.parse(await service.investmentLots(accountId));
  assert.deepEqual(book.history[0].action, action);
  assert.equal(book.lots[0].terms?.rate, "7.1");
  assert.equal(book.lots[1].terms?.rate, "7");
  const exit = { ...command, version: 7, action: { ...sale.action, grossMinor: "300000", feeMinor: "1", taxMinor: "0",
    lots: [{ lotId, quantity: "1", grossMinor: "100000" }, { lotId: book.lots[2].id, quantity: "2", grossMinor: "200000" }] } };
  const preview = await service.previewLot(exit);
  assert.equal(preview.realizedMinor, "-1");
  assert.deepEqual(preview.allocations.map(row => row.netMinor), ["99999", "200000"]);
  await service.recordLot(exit, "two-lots", "manual");
  const after = await service.investmentLots(accountId);
  assert.deepEqual(after.lots.map(row => row.quantity), ["3", "2", "8"]);
  assert.equal(after.cashMinor, "704499");
});

test("saldo migrado, amortização, juros, perdas e centavos finais reconciliam", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Banco" }, "institution");
  const on = "2025-01-01";
  const accountId = await service.createAccount({ institutionId, type: "investment", name: "Conta", currency: "BRL", openingDate: on,
    openingBalanceMinor: 0n, openingInvestments: { stocks: "30000" } }, "account");
  const assetId = await service.createInvestmentAsset({ name: "Ação", type: "ON", category: "stocks" }, "asset", "manual");
  const command = { accountId, on, reference: "Extrato", version: 0 };
  const open = { ...command, action: { kind: "opening" as const, assetId, purpose: "strategic" as const, quantity: "3",
    amountMinor: "19999", feeMinor: "1", valueMinor: "20000", contractedOn: on, liquidity: "D+2", immediate: false } };
  const lotId = await service.recordLot(open, "open", "manual");
  const report = async () => (await service.monthlySummary(on, on)).investments!;
  assert.equal((await report()).financialWealthMinor, "30000");
  await assert.rejects(service.recordLot({ ...open, version: 1 }, "excess", "manual"), { code: "VALIDATION_ERROR" });
  await service.recordLot({ ...command, version: 1, action: { kind: "payment", lotId, grossMinor: "1100", principalMinor: "1000", balanceAfterMinor: "19000",
    tradedOn: on, feeMinor: "0", taxMinor: "10" } }, "coupon", "manual");
  assert.equal((await report()).financialWealthMinor, "30090");
  const sale = { kind: "exit" as const, reason: "sale" as const, tradedOn: on, taxMinor: "0", feeMinor: "0", grossMinor: "6000" };
  for (const version of [2,3,4]) {
    await service.recordLot({ ...command, version, action: { ...sale, lots: [{ lotId, quantity: "1", grossMinor: "6000" }] } }, "sell-" + version, "manual");
  }
  const book = await service.investmentLots(accountId);
  assert.equal(book.lots[0].costMinor, "0");
  assert.equal(book.lots[0].realizedMinor, "-910");
  assert.equal(book.lots[0].interestMinor, "100");
  assert.equal((await report()).financialWealthMinor, "29090");
  assert.deepEqual((await report()).consolidated.activity,
    { purchasesMinor: "0", exitsMinor: "18000", incomeMinor: "90", realizedMinor: "-910" });
});

test("corte vincula a revisão do extrato e concilia o caixa de aportes antigos uma única vez", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Custódia" }, "custody");
  const on = "2025-02-01";
  const base = { institutionId, currency: "BRL", openingDate: "2025-01-01" };
  const bankId = await service.createAccount({ ...base, name: "Banco", type: "checking", openingBalanceMinor: 1000000n }, "bank");
  const accountId = await service.createAccount({ ...base, name: "Corretora", type: "investment", openingBalanceMinor: 0n }, "account");
  await service.createTransfer({ ...metadata, occurredOn: "2025-01-10", fromAccountId: bankId, toAccountId: accountId, amountMinor: "1000000" }, "transfer");
  const assetId = await service.createInvestmentAsset({ name: "Ação", type: "ON", category: "stocks" }, "asset", "manual");
  const position = { accountId, referenceOn: "2025-01-31", cashMinor: "0",
    byCategory: { stocks: "1050000", fixed_income: "0", crypto: "0", real_estate_funds: "0" } };
  const replacesId = await service.recordInvestmentPosition(position, "position", "manual");
  const book = lotBookSchema.parse(await service.investmentLots(accountId));
  assert.equal(book.basePositionId, replacesId);
  assert.equal(book.reconciliation?.debitMinor, "1000000");
  const action = { kind: "opening" as const, basePositionId: book.basePositionId, assetId, purpose: "strategic" as const,
    quantity: "10", amountMinor: "1000000", valueMinor: "1050000", feeMinor: "0", contractedOn: "2025-01-10", liquidity: "D+2", immediate: false };
  const command = { accountId, version: 0, on, reference: "Extrato", action };
  await assert.rejects(service.previewLot(command), { code: "CONFLICT" });
  await assert.rejects(service.previewLot({ ...command, action: { ...action, reconcileDebitMinor: "1" } }), { code: "CONFLICT" });
  const previewed = { ...command, action: { ...action, reconcileDebitMinor: book.reconciliation!.debitMinor } };
  assert.equal((await service.previewLot(previewed)).cashMinor, "-1000000");
  const basePositionId = await service.recordInvestmentPosition({ ...position, replacesId }, "revision", "manual");
  await assert.rejects(service.recordLot(previewed, "stale", "manual"), { code: "CONFLICT" });
  assert.equal(await service.accountBalance(accountId), 1000000n);
  const confirmed = { ...previewed, action: { ...previewed.action, basePositionId } };
  const id = await service.recordLot(confirmed, "open", "manual");
  assert.equal(await service.recordLot(confirmed, "open", "manual"), id);
  assert.equal(await service.accountBalance(accountId), 0n);
  const current = await service.investmentLots(accountId);
  assert.equal(current.reconciliation, undefined);
  assert.ok(current.history[0].transactionId);
  assert.equal(current.history[0].effect.realizedMinor, "0");
  const report = await service.monthlySummary("2025-01-01", on);
  assert.equal(report.investments?.financialWealthMinor, "1050000");
  assert.equal(report.investments?.consolidated.contributionCount, 1);
  assert.deepEqual(report.expenseMinorByCurrency, {});
  await service.recordInvestmentPosition({ ...position, referenceOn: "2025-02-02" }, "later", "manual");
  assert.deepEqual((await service.investmentPositionHistory(accountId)).map(row => !!row.locked), [false, true]);
});

test("reclassificação mantém juros realizados na origem, reparte projeções e respeita carência e datas", async () => {
  const service = new FinanceService(new MemoryRepository());
  const issuerId = await service.createInstitution({ name: "Banco" }, "issuer");
  const on = "2025-01-01";
  const accountId = await service.createAccount({ institutionId: issuerId, name: "Conta", currency: "BRL", openingDate: on,
    type: "investment", openingBalanceMinor: 10000n }, "broker");
  const assetId = await service.createInvestmentAsset({ name: "CDB", issuerId, type: "CDB", category: "fixed_income" }, "asset", "manual");
  const base = { accountId, on, reference: "Extrato" };
  const terms = { mode: "fixed" as const, rate: "10", startsOn: on, maturityOn: "2099-03-01", lockUntil: "2099-01-01",
    convention: "252", payments: "Mensal", fixedReturnMinor: "501", projection: { amountMinor: "10501", on, source: "Banco", assumptions: "Bruto" } };
  const lotId = await service.recordLot({ ...base, version: 0, action: { kind: "buy", assetId, purpose: "strategic",
    contractedOn: on, quantity: "2", amountMinor: "10000", feeMinor: "0", liquidity: "Após carência", immediate: true, terms } }, "buy", "manual");
  const payment = { kind: "payment" as const, lotId, grossMinor: "500", principalMinor: "0", balanceAfterMinor: "10000",
    tradedOn: on, feeMinor: "0", taxMinor: "0" };
  await assert.rejects(service.recordLot({ ...base, version: 1, action: { ...payment, grossMinor: "10000",
    principalMinor: "10000", balanceAfterMinor: "0" } }, "full", "manual"), { code: "VALIDATION_ERROR" });
  await service.recordLot({ ...base, version: 1, action: payment }, "interest", "manual");
  const move = { kind: "reclassify" as const, purpose: "reserve" as const, quantity: "1", lotId };
  for (const version of [2, 3]) {
    await service.recordLot({ ...base, version, on: "2025-01-02", action: move }, "move-" + version, "manual");
    const { portfolio } = (await service.monthlySummary(on, "2099-01-31")).investments!;
    assert.equal(portfolio.strategic.gainMinor, "500");
    assert.equal(portfolio.reserve.gainMinor, "0");
    assert.equal(portfolio.immediateMinor, "0");
  }
  const book = lotBookSchema.parse(await service.investmentLots(accountId));
  assert.deepEqual(book.lots.map(row => row.terms?.fixedReturnMinor), ["251", "250"]);
  assert.deepEqual(book.lots.map(row => row.terms?.projection?.amountMinor), ["5251", "5250"]);
  assert.deepEqual(book.history[0].action.kind === "buy" && book.history[0].action.terms, terms);
  await service.recordLot({ ...base, version: 4, on: "2025-01-03", action: { kind: "valuation", lotId, basis: "market",
    valueMinor: "5100", net: false, executable: false, useForWealth: false } }, "quote", "manual");
  const account = (await service.monthlySummary(on, "2025-01-31")).investments!.accounts[0];
  assert.equal(account.lastOperationOn, "2025-01-03");
  assert.equal(account.referenceOn, on);
  assert.equal(account.portfolio.liquidity[0].valueOn, on);
});

test("classificar abertura preserva transferências do dia, correções de caixa e conciliação", async () => {
  for (const atCreation of [false, true]) {
    const service = new FinanceService(new MemoryRepository());
    const institutionId = await service.createInstitution({ name: "Banco" }, "bank");
    const on = "2025-01-01";
    const base = { institutionId, name: "Conta", currency: "BRL", openingDate: on };
    const bank = await service.createAccount({ ...base, type: "checking", openingBalanceMinor: 500000n }, "checking");
    const openingInvestments = { fixed_income: "100000" };
    const accountId = await service.createAccount({ ...base, type: "investment", openingBalanceMinor: 10000n, openingInvestments,
      ...(atCreation && { openingReserveByCategory: openingInvestments }) }, "investment");
    const summary = async () => (await service.monthlySummary(on, on)).investments!;
    await service.createTransfer({ ...metadata, occurredOn: on, fromAccountId: bank, toAccountId: accountId, amountMinor: "500000" }, "transfer");
    const command = { accountId, referenceOn: on, expectedPositionId: null, category: "fixed_income" as const,
      amountMinor: "100000", fromPurpose: "strategic" as const, toPurpose: "reserve" as const };
    if (!atCreation) await service.reclassifyInvestmentPosition(command, "reserve", "hermes");
    assert.equal((await summary()).financialWealthMinor, "610000");
    assert.equal((await service.investmentLots(accountId)).reconciliation, undefined);
    await service.correctOpeningBalance({ accountId, expectedOpeningBalanceMinor: "10000", openingBalanceMinor: "20000", reason: "Correção" }, "correct");
    const [opening] = await service.investmentPositionHistory(accountId);
    assert.equal(opening.cashMinor, "20000");
    assert.equal(opening.totalMinor, "120000");
    await assert.rejects(service.recordInvestmentPosition({ accountId, referenceOn: on, cashMinor: "20000",
      byCategory: opening.byCategory, purpose: opening.purpose, replacesId: opening.id! }, "ambiguous", "hermes"), { code: "CONFLICT" });
    await service.reclassifyInvestmentPosition({ ...command, expectedPositionId: opening.id, fromPurpose: "reserve", toPurpose: "strategic" }, "back", "manual");
    assert.equal((await summary()).financialWealthMinor, "620000");
    assert.equal((await service.investmentLots(accountId)).reconciliation, undefined);
    assert.equal((await summary()).consolidated.cashMinor, "520000");
  }
});

test("extrato real na abertura mantém caixa próprio e não propaga liquidez para saldo desconhecido", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Banco" }, "bank");
  const referenceOn = "2025-01-01";
  const accountId = await service.createAccount({ institutionId, name: "Conta", currency: "BRL", openingDate: referenceOn,
    type: "investment", openingBalanceMinor: 10000n, openingInvestments: { fixed_income: "100000" } }, "account");
  const expectedPositionId = await service.recordInvestmentPosition({ accountId, referenceOn, cashMinor: "9000",
    byCategory: { fixed_income: "60000" }, purpose: { reserveByCategory: { fixed_income: "40000" } } }, "statement", "manual");
  const move = { accountId, referenceOn, expectedPositionId, category: "fixed_income" as const,
    amountMinor: "10000", fromPurpose: "strategic" as const, toPurpose: "reserve" as const };
  await assert.rejects(service.reclassifyInvestmentPosition({ ...move, liquidity: "D+1" }, "terms", "hermes"), { code: "CONFLICT" });
  await service.reclassifyInvestmentPosition(move, "partial", "manual");
  const summary = (await service.monthlySummary(referenceOn, referenceOn)).investments!;
  assert.equal(summary.portfolio.liquidity[0].terms, null);
  assert.equal(summary.portfolio.reserve.amountMinor, "50000");
  assert.equal(summary.financialWealthMinor, "109000");
  assert.equal((await service.investmentLots(accountId)).reconciliation?.debitMinor, "1000");
});

test("a composição separa conta corrente da poupança na data do relatório", async () => {
  const service = new FinanceService(new MemoryRepository());
  const institutionId = await service.createInstitution({ name: "Banco" }, "bank");
  const base = { institutionId, currency: "BRL", openingDate: "2025-01-01" };
  const fromAccountId = await service.createAccount({ ...base, name: "Corrente", type: "checking", openingBalanceMinor: 50000n }, "checking");
  const toAccountId = await service.createAccount({ ...base, name: "Poupança", type: "savings", openingBalanceMinor: 70000n }, "savings");
  await service.createAccount({ ...base, name: "Corretora", type: "investment", openingBalanceMinor: 10000n }, "broker");
  await service.createTransfer({ ...metadata, occurredOn: "2025-01-10", fromAccountId, toAccountId, amountMinor: "10000" }, "transfer");
  const report = async (to: string) => (await service.monthlySummary(base.openingDate, to)).investments!;
  assert.equal((await report("2025-01-09")).checkingCashMinor, "50000");
  const after = await report("2025-01-10");
  assert.equal(after.checkingCashMinor, "40000");
  assert.equal(after.bankCashMinor, "120000");
  assert.equal(after.knownFinancialWealthMinor, "130000");
});

test("tendências mensais e gastos diários reconciliam com os relatórios existentes", async () => {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const base = { currency: "BRL" as const, openingDate: "2026-08-01", institutionId: null };
  const bank = await service.createAccount({ ...base, name: "Conta", type: "checking", openingBalanceMinor: 100000n }, "trend-bank");
  const card = await service.createAccount({ ...base, name: "Cartão", type: "credit_card", openingBalanceMinor: 0n, cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "trend-card");
  const home = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "trend-home");
  const food = await service.createCategory({ name: "Mercado", type: "expense", parentId: null }, "trend-food");
  const salary = await service.createCategory({ name: "Salário", type: "income", parentId: null }, "trend-salary");
  await service.createIncome({ ...metadata, occurredOn: "2026-09-05", accountId: bank, categoryId: salary, amountMinor: "50000" }, "trend-income");
  const split = await service.createExpense({ ...metadata, occurredOn: "2026-09-10", accountId: bank, amountMinor: "3001", paymentMethod: "pix",
    allocations: [{ categoryId: home, amountMinor: "2000" }, { categoryId: food, amountMinor: "1001" }] }, "trend-split");
  await service.createCreditPurchase({ ...metadata, occurredOn: "2026-10-02", cardAccountId: card, totalAmountMinor: "10000", installmentCount: 3, allocations: [{ categoryId: home, amountMinor: "10000" }] }, "trend-purchase");
  await service.createRefund({ ...metadata, occurredOn: "2026-10-04", originalTransactionId: split.value.id, amountMinor: "3001", accountId: bank }, "trend-refund");
  const cancelled = await service.createExpense({ ...metadata, occurredOn: "2026-10-04", accountId: bank, amountMinor: "777", paymentMethod: "debit", allocations: [{ categoryId: food, amountMinor: "777" }] }, "trend-cancelled");
  await service.reverseTransaction({ transactionId: cancelled.value.id, occurredOn: "2026-10-05", reason: "Duplicada" }, "trend-reversal", { actor: "owner", source: "manual" });

  const loads = repository.reportingLoadCount;
  const trends = reportTrendsSchema.parse(await service.reportTrends("2026-08-01", "2026-10-31"));
  assert.equal(repository.reportingLoadCount, loads + 1);
  assert.deepEqual(trends.map(({ from, to }) => [from, to]), [["2026-08-01", "2026-08-31"], ["2026-09-01", "2026-09-30"], ["2026-10-01", "2026-10-31"]]);
  for (const month of trends) {
    assert.deepEqual(month.categories, await service.categoryReport(month.from, month.to));
    assert.equal(month.investments, undefined);
  }
  assert.deepEqual(trends[0]!.categories, []);
  assert.equal(trends[2]!.categories.find(row => row.categoryId === food)?.expenseMinor, "-1001");

  assert.deepEqual(dailySpendingSchema.parse(await service.dailySpending("2026-09-01", "2026-10-31")), [
    { date: "2026-09-10", expenseMinor: "3001" }, { date: "2026-10-02", expenseMinor: "10000" }, { date: "2026-10-04", expenseMinor: "-3001" },
  ]);
  assert.equal((await service.monthlyReport("2026-10-01", "2026-10-31")).BRL?.expenseMinor, "6999");
});

test("tendências separam aportes de despesas e acompanham o patrimônio de cada mês", async () => {
  const service = new FinanceService(new MemoryRepository());
  const base = { currency: "BRL" as const, openingDate: "2026-08-01", institutionId: null };
  const bank = await service.createAccount({ ...base, name: "Conta", type: "checking", openingBalanceMinor: 500000n }, "wealth-bank");
  const institutionId = await service.createInstitution({ name: "Corretora" }, "wealth-institution");
  const broker = await service.createAccount({ ...base, institutionId, name: "Corretora", type: "investment", openingBalanceMinor: 0n, openingInvestments: { stocks: "200000" } }, "wealth-broker");
  await service.createTransfer({ ...metadata, occurredOn: "2026-09-10", fromAccountId: bank, toAccountId: broker, amountMinor: "150000" }, "wealth-in");
  await service.createTransfer({ ...metadata, occurredOn: "2026-10-10", fromAccountId: broker, toAccountId: bank, amountMinor: "50000" }, "wealth-out");
  const trends = await service.reportTrends("2026-08-01", "2026-10-31");
  assert.deepEqual(trends.map(row => [row.investments?.contributionMinor, row.investments?.cashReturnMinor, row.investments?.investedMinor, row.investments?.knownFinancialWealthMinor]), [
    ["0", "0", "200000", "700000"], ["150000", "0", "200000", "700000"], ["0", "50000", "200000", "700000"],
  ]);
  assert.deepEqual(await service.dailySpending("2026-08-01", "2026-10-31"), []);
  for (const month of trends) {
    const summary = await service.monthlySummary(month.from, month.to);
    assert.equal(month.investments?.knownFinancialWealthMinor, summary.investments?.knownFinancialWealthMinor);
  }
});

test("consulta de tendências limita o intervalo a 24 meses", () => {
  assert.equal(reportTrendsQuerySchema.safeParse({ from: "2025-01-01", to: "2026-12-31" }).success, true);
  assert.equal(reportTrendsQuerySchema.safeParse({ from: "2024-12-31", to: "2026-12-01" }).success, false);
  assert.equal(reportTrendsQuerySchema.safeParse({ from: "2026-12-31", to: "2026-12-01" }).success, false);
});

test("leituras combinadas repetem as individuais e carregam os lançamentos uma única vez", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-25T12:00:00Z") });
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  const bank = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null }, "combined-bank");
  const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null,
    cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "combined-card");
  const home = await service.createCategory({ name: "Casa", type: "expense", parentId: null }, "combined-home");
  const expense = (occurredOn: string, amountMinor: string, key: string) => service.createExpense({ ...metadata, occurredOn, accountId: bank, description: key, amountMinor, paymentMethod: "pix", allocations: [{ categoryId: home, amountMinor }] }, key);
  const september = await expense("2026-09-10", "700", "setembro");
  const wrong = await expense("2026-10-05", "900", "errada");
  await expense("2026-10-06", "400", "outubro");
  await expense("2026-11-02", "100", "futura");
  await service.createCreditPurchase({ ...metadata, cardAccountId: card, occurredOn: "2026-10-07", totalAmountMinor: "1000", installmentCount: 3, allocations: [{ categoryId: home, amountMinor: "1000" }] }, "combined-purchase");
  await service.createRefund({ ...metadata, occurredOn: "2026-10-08", originalTransactionId: september.value.id, amountMinor: "200", accountId: bank }, "combined-refund");
  await service.reverseTransaction({ transactionId: wrong.value.id, occurredOn: "2026-10-09", reason: "Duplicada" }, "combined-reversal", { actor: "owner", source: "manual" });

  const from = "2026-10-01", to = "2026-10-31", seriesFrom = "2026-05-01", previous = { from: "2026-09-01", to: "2026-09-30" };
  const once = async <T>(work: () => Promise<T>) => { const loads = repository.reportingLoadCount; const value = await work(); assert.equal(repository.reportingLoadCount, loads + 1); return value; };
  const summary = await service.monthlySummary(from, to), categories = await service.categoryReport(from, to);
  for (const cycleStartDay of [undefined, 11]) assert.deepEqual(await once(() => service.dashboardReport({ from, to, seriesFrom, cycleStartDay })), { summary, categories, series: await service.monthlySeries(seriesFrom, to, cycleStartDay) });
  assert.deepEqual(await once(() => service.reportDetails({ from, to, trendsFrom: seriesFrom, previous })), {
    trends: await service.reportTrends(seriesFrom, to), days: await service.dailySpending(from, to),
    previous: { categories: await service.categoryReport(previous.from, previous.to), days: await service.dailySpending(previous.from, previous.to) },
  });
  const overview = await once(() => service.financialOverview(from, to));
  assert.deepEqual([overview.summary, overview.categories], [summary, categories]);
  assert.equal(overview.statements[0]?.billedMinor, 333n);
  assert.equal("transactions" in overview, false);
  const cycle = await service.financialOverview("2026-10-11", "2026-11-10", { cycleStartDay: 11 });
  assert.deepEqual(cycle.series.map(row => [row.from, row.to]), [["2026-05-11", "2026-06-10"], ["2026-06-11", "2026-07-10"], ["2026-07-11", "2026-08-10"], ["2026-08-11", "2026-09-10"], ["2026-09-11", "2026-10-10"], ["2026-10-11", "2026-11-10"]]);
  assert.deepEqual(cycle.series.at(-1)?.expenseMinorByCurrency, cycle.summary.expenseMinorByCurrency);
  assert.deepEqual((await once(() => service.financialOverview(from, to, { includeTransactions: true }))).transactions, await service.transactionHistory(from, to));

  const history = await service.transactionHistory(from, to);
  assert.deepEqual(await service.transactionHistory(from, to, { limit: 2 }), history.slice(0, 2));
  assert.deepEqual((await service.transactionHistory(from, to, { search: "outubro", limit: 1 })).map(row => row.description), ["outubro"]);
  const { transactions } = await service.workspaceReferences({ transactions: { latest: 3 }, statements: { from, to }, forecasts: { from, to } });
  assert.deepEqual(transactions.map(row => [row.kind, row.occurredOn]), [["refund", "2026-10-08"], ["expense", "2026-10-07"], ["expense", "2026-10-06"]]);
});
