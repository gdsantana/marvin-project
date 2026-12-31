import assert from "node:assert/strict";
import test from "node:test";
import { correctTransactionSchema, type PreviewTransactionInput } from "@finance/contracts";
import type { FinanceService } from "./index.js";
import { audit, entered, openLedger } from "./test-ledger.js";

function commit(service: FinanceService, input: PreviewTransactionInput, key: string): Promise<unknown> {
  switch (input.operation) {
    case "income": return service.createIncome(input, key);
    case "expense": return service.createExpense(input, key);
    case "transfer": return service.createTransfer(input, key);
    case "credit_purchase": return service.createCreditPurchase(input, key);
    case "cashback": return service.createCashback(input, key);
    case "refund": return service.createRefund(input, key);
    case "statement_payment": return service.payStatement(input, key);
    case "statement_adjustment": return service.createStatementAdjustment(input, key);
  }
}

test("prévia e gravação recusam os mesmos lançamentos inválidos, sem deixar registro", async () => {
  const ledger = openLedger(), { service, repository } = ledger;
  const bank = await ledger.account("checking"), savings = await ledger.account("savings", { openingDate: "2026-06-01" });
  const card = await ledger.card(), otherCard = await ledger.card(), newCard = await ledger.card({ openingDate: "2026-11-01" });
  const home = await ledger.category("Casa"), salary = await ledger.category("Salário", "income"), archived = await ledger.category("Antiga");
  await ledger.category("Ajuste de fatura");
  repository.categories.get(archived)!.isArchived = true;
  const income = (await service.createIncome({ ...entered, accountId: bank, amountMinor: "100", categoryId: salary }, "income")).value;
  const spent = (await ledger.expense(bank, "100", home)).value;
  const { statementId: open } = (await ledger.purchase(card, "500")).value.items[0]!;
  const { statementId: closed } = (await ledger.purchase(otherCard, "500")).value.items[0]!;
  await service.closeStatement(closed, "close");
  const newCardBill = await service.createStatement({ cardAccountId: newCard, cycleStartOn: "2026-10-20", closingOn: "2026-11-20", dueOn: "2026-11-28" });
  repository.items.push({ ...repository.items[0]!, id: crypto.randomUUID(), statementId: newCardBill.id });
  repository.statements.set(newCardBill.id, { ...newCardBill, status: "closed" });

  const missing = crypto.randomUUID();
  const received = { ...entered, operation: "income" as const, accountId: bank, amountMinor: "100", categoryId: salary };
  const paid = { ...entered, operation: "expense" as const, accountId: bank, amountMinor: "100", paymentMethod: "pix" as const, allocations: [{ categoryId: home, amountMinor: "100" }] };
  const moved = { ...entered, operation: "transfer" as const, fromAccountId: bank, toAccountId: savings, amountMinor: "100" };
  const bought = { ...entered, operation: "credit_purchase" as const, cardAccountId: card, totalAmountMinor: "100", installmentCount: 1, allocations: [{ categoryId: home, amountMinor: "100" }] };
  const cashback = { ...entered, operation: "cashback" as const, accountId: card, cardStatementId: open, amountMinor: "100", categoryId: salary };
  const refund = { ...entered, operation: "refund" as const, originalTransactionId: spent.id, accountId: bank, amountMinor: "100" };
  const bill = { ...entered, operation: "statement_payment" as const, statementId: closed, fromAccountId: bank, amountMinor: "500" };
  const adjustment = { ...entered, operation: "statement_adjustment" as const, cardAccountId: card, statementId: open, amountMinor: "100", confirmsUnrecordedDebt: true as const };
  const early = { occurredOn: "2025-12-31" }, postedBefore = { postedOn: "2026-10-24" };
  const cases: Array<[string, Parameters<typeof ledger.refuses>[0][number][1], PreviewTransactionInput]> = [
    ["receita em cartão", "INVALID_ACCOUNT_TYPE", { ...received, accountId: card }],
    ["receita antes da abertura", "VALIDATION_ERROR", { ...received, ...early }],
    ["receita postada antes de ocorrer", "VALIDATION_ERROR", { ...received, ...postedBefore }],
    ["receita em conta inexistente", "NOT_FOUND", { ...received, accountId: missing }],
    ["receita com categoria de despesa", "INVALID_CATEGORY", { ...received, categoryId: home }],
    ["receita com categoria inexistente", "INVALID_CATEGORY", { ...received, categoryId: missing }],
    ["despesa em cartão fora do fluxo de compra", "INVALID_ACCOUNT_TYPE", { ...paid, accountId: card }],
    ["despesa com categoria arquivada", "INVALID_CATEGORY", { ...paid, allocations: [{ categoryId: archived, amountMinor: "100" }] }],
    ["despesa com categoria de receita", "INVALID_CATEGORY", { ...paid, allocations: [{ categoryId: salary, amountMinor: "100" }] }],
    ["despesa com alocação menor que o total", "VALIDATION_ERROR", { ...paid, allocations: [{ categoryId: home, amountMinor: "99" }] }],
    ["despesa postada antes de ocorrer", "VALIDATION_ERROR", { ...paid, ...postedBefore }],
    ["transferência para a mesma conta", "CURRENCY_MISMATCH", { ...moved, toAccountId: bank }],
    ["transferência antes da abertura do destino", "VALIDATION_ERROR", { ...moved, occurredOn: "2026-05-31" }],
    ["transferência antes da abertura da origem", "VALIDATION_ERROR", { ...moved, fromAccountId: savings, toAccountId: bank, occurredOn: "2026-05-31" }],
    ["compra parcelada em conta corrente", "INVALID_ACCOUNT_TYPE", { ...bought, cardAccountId: bank }],
    ["compra antes da abertura do cartão", "VALIDATION_ERROR", { ...bought, ...early }],
    ["compra com alocação maior que o total", "VALIDATION_ERROR", { ...bought, allocations: [{ categoryId: home, amountMinor: "101" }] }],
    ["compra com mais parcelas que centavos", "VALIDATION_ERROR", { ...bought, totalAmountMinor: "2", installmentCount: 3, allocations: [{ categoryId: home, amountMinor: "2" }] }],
    ["compra em fatura fechada", "CONFLICT", { ...bought, cardAccountId: otherCard }],
    ["cashback no cartão sem fatura", "VALIDATION_ERROR", { ...cashback, cardStatementId: undefined }],
    ["cashback em conta com fatura", "INVALID_ACCOUNT_TYPE", { ...cashback, accountId: bank }],
    ["cashback na fatura de outro cartão", "NOT_FOUND", { ...cashback, cardStatementId: closed }],
    ["cashback em fatura fechada", "CONFLICT", { ...cashback, accountId: otherCard, cardStatementId: closed }],
    ["estorno de receita", "INVALID_REFUND", { ...refund, originalTransactionId: income.id }],
    ["estorno em outra conta", "INVALID_REFUND", { ...refund, accountId: savings }],
    ["estorno acima da compra", "INVALID_REFUND", { ...refund, amountMinor: "101" }],
    ["estorno antes da abertura", "VALIDATION_ERROR", { ...refund, ...early }],
    ["pagamento de fatura inexistente", "NOT_FOUND", { ...bill, statementId: missing }],
    ["pagamento de fatura aberta", "CONFLICT", { ...bill, statementId: open }],
    ["pagamento com cartão", "INVALID_ACCOUNT_TYPE", { ...bill, fromAccountId: card }],
    ["pagamento acima da fatura", "INSUFFICIENT_STATEMENT_BALANCE", { ...bill, amountMinor: "501" }],
    ["pagamento antes da abertura do cartão", "VALIDATION_ERROR", { ...bill, statementId: newCardBill.id }],
    ["ajuste em conta corrente", "INVALID_ACCOUNT_TYPE", { ...adjustment, cardAccountId: bank, statementId: undefined }],
    ["ajuste na fatura de outro cartão", "VALIDATION_ERROR", { ...adjustment, cardAccountId: otherCard }],
    ["ajuste em fatura inexistente", "NOT_FOUND", { ...adjustment, statementId: missing }],
  ];
  await ledger.refuses(cases.flatMap(([label, code, input]) => [
    [`${label} (prévia)`, code, () => service.previewTransaction(input)],
    [`${label} (gravação)`, code, () => commit(service, input, `refused-${label}`)],
  ]));
});

test("valores e datas no limite são aceitos e quitam a fatura", async () => {
  const ledger = openLedger(), { service } = ledger;
  const bank = await ledger.account("checking"), card = await ledger.card();
  await service.createIncome({ ...entered, occurredOn: "2026-01-01", postedOn: "2026-01-01", accountId: bank, amountMinor: "1", categoryId: null }, "opening-day");
  const { statementId } = (await ledger.purchase(card, "500")).value.items[0]!;
  await service.closeStatement(statementId, "close");
  await assert.rejects(service.closeStatement(statementId, "close-again"), { code: "CONFLICT" });
  const pay = (amountMinor: string) => service.payStatement({ ...entered, statementId, fromAccountId: bank, amountMinor }, ledger.key());
  await pay("200");
  assert.equal((await ledger.repository.statements.get(statementId))?.status, "partially_paid");
  await assert.rejects(pay("301"), { code: "INSUFFICIENT_STATEMENT_BALANCE" });
  await pay("300");
  assert.equal((await ledger.repository.statements.get(statementId))?.status, "paid");
  assert.equal(await service.accountBalance(card), 0n);
  assert.equal(await service.accountBalance(bank), 100000n + 1n - 500n);
});

test("estornos parciais somam o valor original e devolvem cada centavo à categoria certa", async () => {
  const ledger = openLedger(), { service } = ledger;
  const bank = await ledger.account("checking");
  const [home, food, leisure] = [await ledger.category("Casa"), await ledger.category("Mercado"), await ledger.category("Lazer")];
  const { value: { id } } = await service.createExpense({ ...entered, accountId: bank, amountMinor: "100", paymentMethod: "debit",
    allocations: [{ categoryId: home, amountMinor: "50" }, { categoryId: food, amountMinor: "49" }, { categoryId: leisure, amountMinor: "1" }] }, "split");
  const refund = async (amountMinor: string) => {
    const { value } = await service.createRefund({ ...entered, originalTransactionId: id, accountId: bank, amountMinor }, ledger.key());
    return Object.fromEntries(ledger.repository.allocations.filter(row => row.transactionId === value.id).map(row => [row.categoryId, row.amountMinor]));
  };
  // Proportional shares are 25, 24 and 0. The missing cent goes to the first category that still has room.
  assert.deepEqual(await refund("50"), { [home!]: 26n, [food!]: 24n });
  assert.deepEqual(await refund("49"), { [home!]: 24n, [food!]: 25n });
  await assert.rejects(refund("2"), { code: "INVALID_REFUND" });
  assert.deepEqual(await refund("1"), { [leisure!]: 1n });
  await assert.rejects(refund("1"), { code: "INVALID_REFUND" });
  assert.equal(await service.accountBalance(bank), 100000n);
  assert.ok((await service.categoryReport("2026-10-01", "2026-10-31")).every(row => row.expenseMinor === "0"));
});

test("reversão compensa contas e categorias, registra o motivo e cria o substituto", async () => {
  const ledger = openLedger(), { service, repository } = ledger;
  const bank = await ledger.account("checking"), savings = await ledger.account("savings", { openingBalanceMinor: 0n }), home = await ledger.category("Casa");
  const reverse = (transactionId: string, replacement?: Parameters<typeof service.reverseTransaction>[0]["replacement"]) => service.reverseTransaction({
    transactionId, occurredOn: "2026-10-26", reason: "Valor errado", replacement,
  }, ledger.key(), audit);
  const { value: wrong } = await ledger.expense(bank, "100", home);
  const { reversal, replacement } = (await reverse(wrong.id, { ...entered, kind: "expense", accountId: bank, amountMinor: "80", paymentMethod: "debit", allocations: [{ categoryId: home, amountMinor: "80" }] })).value;
  assert.equal(replacement?.paymentMethod, "debit");
  assert.equal(replacement.source, audit.source);
  assert.deepEqual(repository.allocations.filter(row => row.transactionId === reversal.id).map(row => [row.categoryId, row.amountMinor]), [[home, 100n]]);
  assert.deepEqual(repository.revisions.filter(row => row.transactionId === reversal.id).map(row => [row.reason, row.actor]), [["Valor errado", "owner"]]);
  assert.equal(await service.accountBalance(bank), 100000n - 80n);

  const { value: transfer } = await service.createTransfer({ ...entered, fromAccountId: bank, toAccountId: savings, amountMinor: "500" }, "transfer");
  const history = async (id: string) => (await service.transactionsById([id]))[0]!;
  assert.equal((await history(transfer.id)).canReverse, true);
  await reverse(transfer.id, { ...entered, kind: "transfer", fromAccountId: bank, toAccountId: savings, amountMinor: "300" });
  assert.equal(await service.accountBalance(savings), 300n);
  assert.equal(await service.accountBalance(bank), 100000n - 80n - 300n);
  assert.equal((await history(transfer.id)).canReverse, false);

  await ledger.refuses([
    ["transação inexistente", "CONFLICT", () => reverse(crypto.randomUUID())],
    ["reversão de uma reversão", "CONFLICT", () => reverse(reversal.id)],
    ["segunda reversão", "CONFLICT", () => reverse(wrong.id)],
    ["reversão antes da abertura", "VALIDATION_ERROR", () => service.reverseTransaction({ transactionId: replacement.id, occurredOn: "2025-12-31", reason: "Data" }, "early", audit)],
  ]);
});

test("correções exigem mudança, soma exata e categoria compatível", async () => {
  const ledger = openLedger(), { service } = ledger;
  const bank = await ledger.account("checking"), savings = await ledger.account("savings");
  const home = await ledger.category("Casa"), food = await ledger.category("Mercado"), salary = await ledger.category("Salário", "income");
  const { value: spent } = await ledger.expense(bank, "100", home);
  const { value: received } = await service.createIncome({ ...entered, accountId: bank, amountMinor: "100", categoryId: null }, "income");
  const { value: transfer } = await service.createTransfer({ ...entered, fromAccountId: bank, toAccountId: savings, amountMinor: "100" }, "transfer");
  const correct = (transactionId: string, change: { metadata?: object; allocations?: Array<{ categoryId: string | null; amountMinor: string }> }) =>
    service.correctTransaction({ transactionId, reason: "Revisão", metadata: {}, ...change }, ledger.key(), audit);
  const all = (categoryId: string, amountMinor = "100") => ({ allocations: [{ categoryId, amountMinor }] });
  await ledger.refuses([
    ["correção vazia", "VALIDATION_ERROR", () => correct(spent.id, {})],
    ["transação inexistente", "CONFLICT", () => correct(crypto.randomUUID(), { metadata: { notes: "x" } })],
    ["soma diferente", "VALIDATION_ERROR", () => correct(spent.id, all(food, "99"))],
    ["despesa em categoria de receita", "INVALID_CATEGORY", () => correct(spent.id, all(salary))],
    ["receita em categoria de despesa", "INVALID_CATEGORY", () => correct(received.id, all(home))],
    ["transferência com categoria", "CONFLICT", () => correct(transfer.id, all(home))],
  ]);
  await assert.rejects(correct(spent.id, correctTransactionSchema.parse({ transactionId: spent.id, reason: "Vazia", metadata: {} })), { code: "VALIDATION_ERROR" });
  await correct(spent.id, all(food));
  await correct(received.id, all(salary));
  assert.deepEqual((await service.categoryReport("2026-10-01", "2026-10-31")).map(row => [row.categoryName, row.incomeMinor, row.expenseMinor]), [
    ["Mercado", "0", "100"], ["Salário", "100", "0"],
  ]);
});

test("corrigir a descrição de um lançamento pendente não o confirma", async () => {
  const ledger = openLedger(), { service } = ledger, bank = await ledger.account("checking");
  const { value: { id } } = await service.createIncome({ ...entered, reviewStatus: "needs_review", accountId: bank, amountMinor: "100", categoryId: null }, "pending");
  const correct = (metadata: object) => service.correctTransaction(correctTransactionSchema.parse({ transactionId: id, reason: "Revisão", metadata }), ledger.key(), audit);
  const current = async () => { const [row] = await service.transactionsById([id]); return [row!.description, row!.reviewStatus]; };
  await correct({ description: "Pix recebido" });
  assert.deepEqual(await current(), ["Pix recebido", "needs_review"]);
  await correct({ reviewStatus: "confirmed" });
  assert.deepEqual(await current(), ["Pix recebido", "confirmed"]);
});

test("previsões recusam cartão, data anterior e categoria errada, e só mudam enquanto projetadas", async () => {
  const ledger = openLedger(), { service } = ledger;
  const bank = await ledger.account("checking"), card = await ledger.card(), home = await ledger.category("Casa"), salary = await ledger.category("Salário", "income");
  const plan = (change: object = {}) => service.createExpenseForecast({ accountId: bank, expectedOn: "2026-10-31", amountMinor: "100", categoryId: home, description: "Conta", ...change }, ledger.key());
  const realize = (id: string) => service.realizeExpenseForecast(id, { ...entered, paymentMethod: "pix" }, ledger.key());
  const realized = (await plan()).value.id, cancelled = (await plan({ expectedOn: "2026-10-01" })).value.id;
  await realize(realized);
  await service.cancelExpenseForecast(cancelled, "cancel");
  await ledger.refuses([
    ["previsão em cartão", "INVALID_ACCOUNT_TYPE", () => plan({ accountId: card })],
    ["previsão antes da abertura", "VALIDATION_ERROR", () => plan({ expectedOn: "2025-12-31" })],
    ["previsão com categoria de receita", "INVALID_CATEGORY", () => plan({ categoryId: salary })],
    ["realizar inexistente", "NOT_FOUND", () => realize(crypto.randomUUID())],
    ["realizar de novo", "CONFLICT", () => realize(realized)],
    ["realizar cancelada", "CONFLICT", () => realize(cancelled)],
    ["cancelar realizada", "CONFLICT", () => service.cancelExpenseForecast(realized, "cancel-realized")],
    ["cancelar inexistente", "NOT_FOUND", () => service.cancelExpenseForecast(crypto.randomUUID(), "cancel-missing")],
  ]);
  // Pending items from other periods stay visible, finished ones appear only in their own period.
  const old = (await plan({ expectedOn: "2026-02-01" })).value.id;
  const listed = async (from: string, to: string, pending?: boolean) => (await service.listExpenseForecasts(from, to, undefined, pending)).map(row => row.id);
  assert.deepEqual(await listed("2026-10-01", "2026-10-31"), [realized, cancelled]);
  assert.deepEqual(await listed("2026-10-01", "2026-10-31", true), [realized, cancelled, old]);
  assert.deepEqual(await listed("2026-11-01", "2026-11-30", true), [old]);
});

test("cadastros recusam vínculos inexistentes e configurações de cartão fora do intervalo", async () => {
  const ledger = openLedger(), { service, cardSettings } = ledger;
  const bank = await ledger.account("checking"), card = await ledger.card(), missing = crypto.randomUUID();
  const configure = (change: object) => service.configureCard({ ...cardSettings, accountId: card, ...change }, ledger.key());
  await ledger.refuses([
    ["conta em outra moeda", "CURRENCY_MISMATCH", () => ledger.account("checking", { currency: "EUR" })],
    ["conta em instituição inexistente", "NOT_FOUND", () => ledger.account("checking", { institutionId: missing })],
    ["cartão sem configuração", "VALIDATION_ERROR", () => ledger.card({ cardSettings: undefined })],
    ["conta corrente com configuração de cartão", "INVALID_ACCOUNT_TYPE", () => ledger.account("checking", { cardSettings })],
    ["categoria com mãe inexistente", "NOT_FOUND", () => service.createCategory({ name: "Filha", type: "expense", parentId: missing }, "child")],
    ["configuração em conta corrente", "INVALID_ACCOUNT_TYPE", () => configure({ accountId: bank })],
    ["leitura da configuração em conta corrente", "INVALID_ACCOUNT_TYPE", () => service.cardSettings(bank)],
    ...[{ closingDay: 0 }, { closingDay: 32 }, { dueDay: 0 }, { dueDay: 32 }, { creditLimitMinor: -1n }].map(change =>
      [`configuração ${Object.keys(change)[0]}`, "VALIDATION_ERROR", () => configure(change)] as Parameters<typeof ledger.refuses>[0][number]),
  ]);
  for (const change of [{ closingDay: 1, dueDay: 31 }, { closingDay: 31, dueDay: 1 }, { creditLimitMinor: 0n }]) await configure(change);
  assert.equal((await service.listAccounts()).find(row => row.id === card)?.availableCreditMinor, 0n);
  await configure({ creditLimitMinor: null });
  assert.equal((await service.listAccounts()).find(row => row.id === card)?.availableCreditMinor, null);
});
