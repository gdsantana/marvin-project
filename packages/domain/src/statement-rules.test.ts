import assert from "node:assert/strict";
import test from "node:test";
import { entered, openLedger } from "./test-ledger.js";

/** A card whose opening debt was informed after the account existed, so no statement holds it yet. */
async function legacyCard(ledger: ReturnType<typeof openLedger>, openingDate = "2026-08-01") {
  const card = await ledger.card({ openingDate });
  await ledger.service.correctOpeningBalance({ accountId: card, expectedOpeningBalanceMinor: "0", openingBalanceMinor: "-800", reason: "Dívida anterior" }, ledger.key());
  const statement = (cycleStartOn: string, closingOn: string) => ledger.service.createStatement({ cardAccountId: card, cycleStartOn, closingOn, dueOn: `${closingOn.slice(0, 8)}28` });
  const allocate = (input: { statementId?: string; sourceStatementId?: string; amountMinor?: string; reason?: string; cardAccountId?: string }) =>
    ledger.service.allocateOpeningDebt({ cardAccountId: card, amountMinor: "800", confirmsOutstandingDebt: true, ...input }, ledger.key());
  const debts = () => Object.fromEntries([...ledger.repository.statements.values()].filter(row => row.openingDebtMinor != null).map(row => [row.id, row.openingDebtMinor]));
  return { card, statement, allocate, debts };
}

test("ciclos encostados são aceitos e datas inválidas ou sobrepostas são recusadas", async () => {
  const ledger = openLedger(), { service } = ledger, card = await ledger.card(), bank = await ledger.account("checking");
  const create = (cycleStartOn: string, closingOn: string, dueOn: string, cardAccountId = card) => service.createStatement({ cardAccountId, cycleStartOn, closingOn, dueOn });
  const october = await create("2026-09-20", "2026-10-20", "2026-10-20");
  assert.equal((await create("2026-09-25", "2026-10-20", "2026-10-28")).id, october.id, "o mesmo fechamento devolve a fatura existente");
  await create("2026-10-20", "2026-11-20", "2026-11-28");
  await create("2026-08-20", "2026-09-20", "2026-09-28");
  await ledger.refuses([
    ["fatura de conta corrente", "INVALID_ACCOUNT_TYPE", () => create("2026-12-20", "2027-01-20", "2027-01-28", bank)],
    ["ciclo sem duração", "VALIDATION_ERROR", () => create("2027-01-20", "2027-01-20", "2027-01-28")],
    ["vencimento antes do fechamento", "VALIDATION_ERROR", () => create("2026-12-20", "2027-01-20", "2027-01-19")],
    ["ciclo que invade o anterior", "CONFLICT", () => create("2026-11-19", "2026-12-20", "2026-12-28")],
    ["ciclo que invade o seguinte", "CONFLICT", () => create("2026-07-20", "2026-08-21", "2026-08-28")],
    ["fechar fatura inexistente", "NOT_FOUND", () => service.closeStatement(crypto.randomUUID(), "close-missing")],
  ]);
});

test("a dívida de abertura entra uma única vez, em fatura aberta do cartão e nunca acima do valor registrado", async () => {
  const ledger = openLedger(), { service } = ledger, bank = await ledger.account("checking");
  const { card, statement, allocate, debts } = await legacyCard(ledger);
  const beforeOpening = await statement("2026-06-20", "2026-07-20"), closed = await statement("2026-08-20", "2026-09-20"), open = await statement("2026-09-20", "2026-10-20");
  await service.closeStatement(closed.id, "close");
  await ledger.refuses([
    ["conta corrente", "INVALID_ACCOUNT_TYPE", () => allocate({ cardAccountId: bank })],
    ["acima da dívida", "VALIDATION_ERROR", () => allocate({ statementId: open.id, amountMinor: "801" })],
    ["fatura fechada", "CONFLICT", () => allocate({ statementId: closed.id })],
    ["fatura anterior à abertura", "CONFLICT", () => allocate({ statementId: beforeOpening.id })],
    ["fatura inexistente", "CONFLICT", () => allocate({ statementId: crypto.randomUUID() })],
  ]);
  const pendingDebt = async () => (await service.listAccounts()).find(row => row.id === card)?.hasUnallocatedOpeningDebt;
  assert.equal(await pendingDebt(), true);
  assert.equal(await allocate({ statementId: open.id }), open.id);
  assert.deepEqual(debts(), { [open.id]: 800n });
  assert.equal(await pendingDebt(), false);
  assert.equal((await service.statementDetail(open.id)).billedMinor, 800n);
  await assert.rejects(allocate({ statementId: open.id }), { code: "CONFLICT" });
});

test("sem fatura escolhida, a dívida vai para a mais antiga com lançamentos, depois para o ciclo atual", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-25T12:00:00Z") });
  for (const [label, purchases, expected] of [
    ["duas faturas com lançamentos", ["2026-10-21", "2026-10-01"], "2026-10-20"],
    ["somente o ciclo atual e um futuro", ["2026-12-01", "2026-10-21"], "2026-11-20"],
    ["somente um ciclo futuro", ["2026-12-01"], "2026-11-20"],
    ["nenhuma fatura", [], "2026-11-20"],
  ] as const) {
    const ledger = openLedger(), { card, allocate, debts } = await legacyCard(ledger);
    for (const occurredOn of purchases) await ledger.purchase(card, "100", occurredOn);
    const id = await allocate({});
    assert.equal(ledger.repository.statements.get(id)?.closingOn, expected, label);
    assert.equal(ledger.repository.statements.get(id)?.dueOn, `${expected.slice(0, 8)}28`, label);
    assert.deepEqual(debts(), { [id]: 800n }, label);
  }
  const ledger = openLedger(), { statement, allocate } = await legacyCard(ledger);
  await statement("2026-09-20", "2026-10-20");
  const current = await statement("2026-10-20", "2026-11-20");
  assert.equal(await allocate({}), current.id, "faturas vazias não atraem a dívida para um ciclo encerrado");
});

test("o vínculo da dívida só muda para uma fatura anterior, sem pagamentos e com motivo quando necessário", async () => {
  const ledger = openLedger(), { service, repository } = ledger, { card, statement, allocate, debts } = await legacyCard(ledger);
  const september = await statement("2026-08-20", "2026-09-20"), october = await statement("2026-09-20", "2026-10-20");
  const november = await statement("2026-10-20", "2026-11-20"), december = await statement("2026-11-20", "2026-12-20");
  await ledger.purchase(card, "300", "2026-10-01");
  await ledger.purchase(card, "200", "2026-09-01");
  await allocate({ statementId: november.id });
  repository.payments.push({ id: crypto.randomUUID(), statementId: september.id, transferTransactionId: crypto.randomUUID(), amountMinor: 1n });
  const move = (change: Parameters<typeof allocate>[0] = {}) => allocate({ sourceStatementId: november.id, statementId: october.id, ...change });
  await ledger.refuses([
    ["origem sem a dívida", "CONFLICT", () => move({ sourceStatementId: december.id })],
    ["valor parcial", "CONFLICT", () => move({ amountMinor: "799" })],
    ["destino posterior", "CONFLICT", () => move({ statementId: december.id, reason: "Engano" })],
    ["destino com pagamento", "CONFLICT", () => move({ statementId: september.id, reason: "Engano" })],
  ]);
  assert.equal(await move(), october.id);
  assert.deepEqual(debts(), { [october.id]: 800n });

  repository.payments.length = 0;
  await ledger.refuses([["origem com lançamentos exige motivo", "CONFLICT", () => move({ sourceStatementId: october.id, statementId: september.id })]]);
  await service.closeStatement(september.id, "close-september");
  const reclose = { sourceStatementId: october.id, statementId: september.id };
  await ledger.refuses([["destino fechado exige motivo", "CONFLICT", () => move(reclose)]]);
  assert.equal(await move({ ...reclose, reason: "Dívida era de setembro" }), september.id);
  assert.deepEqual(debts(), { [september.id]: 800n });
  assert.equal(repository.statements.get(september.id)?.status, "closed");
  assert.equal((await service.statementDetail(september.id)).billedMinor, 1000n);
});

test("a lista de faturas inclui os limites do período, omite as vazias e oferece destinos de correção sob pedido", async () => {
  const ledger = openLedger(), { service, repository } = ledger, { card, statement, allocate } = await legacyCard(ledger);
  const september = await statement("2026-08-20", "2026-09-20");
  await service.closeStatement(september.id, "close");
  const other = await ledger.card();
  const november = (await ledger.purchase(other, "500", "2026-10-25")).value.items[0]!.statementId;
  const october = (await ledger.purchase(card, "300", "2026-10-01")).value.items[0]!.statementId;
  await allocate({ statementId: october });
  const ids = async (from: string, to: string, options: object = {}) => {
    const rows = await service.statementDetails({ from, to, ...options });
    assert.deepEqual((await service.statementForecast(from, to, "includePending" in options, "includeOpeningDebtTargets" in options)).BRL?.map(row => row.statementId) ?? [], rows.map(row => row.id));
    return rows.map(row => row.id);
  };
  assert.deepEqual(await ids("2026-10-28", "2026-11-28"), [october, november], "ordem de vencimento, não de cadastro");
  assert.deepEqual(await ids("2026-10-29", "2026-11-27"), []);
  assert.deepEqual(await ids("2026-11-28", "2026-11-28"), [november]);
  assert.deepEqual(await ids("2027-01-01", "2027-01-31", { includePending: true }), [october, november]);
  assert.deepEqual(await ids("2026-09-01", "2026-09-30"), []);
  assert.deepEqual(await ids("2026-09-01", "2026-09-30", { includeOpeningDebtTargets: true }), [september.id]);
  await service.closeStatement(october, "close-october");
  assert.deepEqual(await ids("2026-09-01", "2026-09-30", { includeOpeningDebtTargets: true }), [], "sem origem aberta não há o que corrigir");
  repository.payments.push({ id: crypto.randomUUID(), statementId: october, transferTransactionId: crypto.randomUUID(), amountMinor: 1100n });
  assert.deepEqual(await ids("2027-01-01", "2027-01-31", { includePending: true }), [november]);
});

test("o vencimento conta no fuso do cartão e o atraso só começa no dia seguinte", async t => {
  const ledger = openLedger(), { service } = ledger, card = await ledger.card();
  const { statementId } = (await ledger.purchase(card, "100", "2026-10-01")).value.items[0]!;
  await service.closeStatement(statementId, "close");
  const statusAt = async (now: string) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
    try { return (await service.statementDetail(statementId)).status; } finally { t.mock.timers.reset(); }
  };
  assert.equal(await statusAt("2026-10-29T02:59:00Z"), "closed"); // Still October 28 in São Paulo.
  assert.equal(await statusAt("2026-10-29T03:00:00Z"), "overdue");
});

test("estorno no cartão entra na próxima fatura aberta, mesmo com faturas antigas fechadas", async () => {
  const ledger = openLedger(), { service, repository } = ledger, card = await ledger.card();
  const purchase = await ledger.purchase(card, "900", "2026-10-01", 3);
  const [october, november, december] = purchase.value.items.map(item => item.statementId);
  await service.closeStatement(october!, "close-october");
  const refund = async (occurredOn: string) => {
    const input = { ...entered, occurredOn, originalTransactionId: purchase.value.transaction.id, accountId: card, amountMinor: "100" };
    const preview = await service.previewTransaction({ ...input, operation: "refund" });
    const { value } = await service.createRefund(input, ledger.key());
    const statementId = repository.items.find(item => item.sourceTransactionId === value.id)!.statementId;
    if (preview.statementId) assert.equal(statementId, preview.statementId);
    return { statementId, plan: preview.statementPlan };
  };
  assert.equal((await refund("2026-10-05")).statementId, november);
  assert.equal((await refund("2026-11-19")).statementId, november);
  assert.equal((await refund("2026-11-20")).statementId, december);
  const planned = await refund("2026-12-20");
  assert.deepEqual(planned.plan, { cycleStartOn: "2026-12-20", closingOn: "2027-01-20", dueOn: "2027-01-28" });
  assert.equal(repository.statements.get(planned.statementId)?.closingOn, "2027-01-20");
});
