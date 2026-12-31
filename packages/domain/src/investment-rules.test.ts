import assert from "node:assert/strict";
import test from "node:test";
import type { LotCommand } from "@finance/contracts";
import { audit, entered, openLedger } from "./test-ledger.js";

type Action = LotCommand["action"];
const on = "2025-03-10";
const contract = { mode: "fixed" as const, rate: "10", startsOn: on, maturityOn: "2025-06-10", convention: "252", payments: "No vencimento" };

/** A broker with R$ 1.000,00 in cash, one stock and one CDB in the catalogue. */
async function custody() {
  const ledger = openLedger(), { service } = ledger;
  const issuerId = await service.createInstitution({ name: "Emissor" }, "issuer");
  const accountId = await ledger.broker({ openingDate: "2025-01-01", openingBalanceMinor: 100000n });
  const stock = await service.createInvestmentAsset({ name: "Ação", type: "ON", category: "stocks" }, "stock", "manual");
  const bond = await service.createInvestmentAsset({ name: "CDB", type: "CDB", category: "fixed_income", issuerId }, "bond", "manual");
  const version = async () => (await service.investmentLots(accountId)).version;
  const record = async (action: Action, date = on, change: Partial<LotCommand> = {}) =>
    service.recordLot({ accountId, on: date, reference: "Nota", version: await version(), action, ...change }, ledger.key(), "manual");
  const buy = { kind: "buy" as const, assetId: stock, purpose: "strategic" as const, contractedOn: on, quantity: "10", amountMinor: "10000", feeMinor: "0", liquidity: "D+2", immediate: false };
  const sell = (lots: Array<[lotId: string, quantity: string, grossMinor: string]>) => ({
    kind: "exit" as const, reason: "sale" as const, tradedOn: on, feeMinor: "0", taxMinor: "0",
    grossMinor: String(lots.reduce((sum, [, , gross]) => sum + Number(gross), 0)), lots: lots.map(([lotId, quantity, grossMinor]) => ({ lotId, quantity, grossMinor })),
  });
  const lots = async () => (await service.investmentLots(accountId)).lots;
  return { ...ledger, issuerId, accountId, stock, bond, record, buy, bondBuy: { ...buy, assetId: bond, terms: contract }, sell, lots };
}

test("o catálogo exige classe compatível e emissor ativo para títulos", async () => {
  const { service, repository, refuses, issuerId } = await custody();
  const archived = await service.createInstitution({ name: "Encerrado" }, "archived");
  repository.institutions.get(archived)!.isArchived = true;
  const create = (change: object) => service.createInvestmentAsset({ name: "Título", type: "CDB", category: "fixed_income", issuerId, ...change }, crypto.randomUUID(), "manual");
  await refuses([
    ["CDB como ação", "VALIDATION_ERROR", () => create({ category: "stocks" })],
    ["título sem emissor", "VALIDATION_ERROR", () => create({ issuerId: undefined })],
    ["emissor inexistente", "NOT_FOUND", () => create({ issuerId: crypto.randomUUID() })],
    ["emissor arquivado", "NOT_FOUND", () => create({ issuerId: archived })],
  ]);
});

test("compras de ativo recusam caixa insuficiente, contrato incoerente e datas fora de ordem", async () => {
  const broker = await custody(), { record, buy, bondBuy, stock } = broker;
  const bank = await broker.account("checking", { openingDate: "2025-01-01" }), newBank = await broker.account("checking", { openingDate: "2025-03-11" });
  const card = await broker.card({ openingDate: "2025-01-01" });
  await broker.refuses([
    ["caixa insuficiente por causa da taxa", "VALIDATION_ERROR", () => record({ ...buy, amountMinor: "100000", feeMinor: "1" })],
    ["quantidade × preço diferente do total", "VALIDATION_ERROR", () => record({ ...buy, unitPrice: "10.01" })],
    ["ação com contrato de renda fixa", "VALIDATION_ERROR", () => record({ ...bondBuy, assetId: stock })],
    ["título sem contrato", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: undefined })],
    ["contratação depois da liquidação", "VALIDATION_ERROR", () => record({ ...buy, contractedOn: "2025-03-11" })],
    ["título vencido na compra", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, maturityOn: "2025-03-09", startsOn: "2025-03-01" } })],
    ["início depois do vencimento", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, startsOn: "2025-06-11" } })],
    ["carência depois do vencimento", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, lockUntil: "2025-06-11" } })],
    ["projeção futura", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, projection: { amountMinor: "1", on: "2025-03-11", source: "Banco", assumptions: "Bruto" } } })],
    ["CDI negativo", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, mode: "cdi_percent", rate: "-1" } })],
    ["CDI zero", "VALIDATION_ERROR", () => record({ ...bondBuy, terms: { ...contract, mode: "cdi_percent", rate: "0" } })],
    ["ativo inexistente", "VALIDATION_ERROR", () => record({ ...buy, assetId: crypto.randomUUID() })],
    ["liquidação futura", "VALIDATION_ERROR", () => record({ ...buy }, "2999-01-01")],
    ["liquidação antes da abertura", "VALIDATION_ERROR", () => record({ ...buy, contractedOn: "2024-12-31" }, "2024-12-31")],
    ["versão antiga", "CONFLICT", () => record(buy, on, { version: 3 })],
    ["origem em cartão", "INVALID_ACCOUNT_TYPE", () => record({ ...buy, bankId: card })],
    ["origem ainda não aberta", "VALIDATION_ERROR", () => record({ ...buy, bankId: newBank })],
["duas origens", "VALIDATION_ERROR", () => record({ ...buy, bankId: bank, transferId: crypto.randomUUID() })],
    ["conta que não é de investimento", "INVALID_ACCOUNT_TYPE", () => record(buy, "2025-03-12", { accountId: bank, version: 0 })],
  ]);
  const lotId = await record({ ...buy, amountMinor: "99999", feeMinor: "1" });
  assert.equal((await broker.lots()).find(lot => lot.id === lotId)?.costMinor, "100000");
  assert.equal((await broker.service.investmentLots(broker.accountId)).cashMinor, "0");
  await broker.refuses([["operação anterior à última", "CONFLICT", () => record({ ...buy, contractedOn: "2025-03-01" }, "2025-03-09")]]);
});

test("uma compra só usa transferência recebida do banco, com saldo e ainda não revertida", async () => {
  const broker = await custody(), { service, accountId, record, buy } = broker;
  const bank = await broker.account("checking", { openingDate: "2025-01-01" }), other = await broker.broker({ openingDate: "2025-01-01", openingBalanceMinor: 5000n });
  const send = async (fromAccountId: string, toAccountId: string, amountMinor: string) =>
    (await service.createTransfer({ ...entered, occurredOn: on, fromAccountId, toAccountId, amountMinor }, broker.key())).value.id;
  const received = await send(bank, accountId, "10000"), reversed = await send(bank, accountId, "20000");
  const returned = await send(accountId, bank, "1000"), fromBroker = await send(other, accountId, "3000");
  const reverse = (transactionId: string) => service.reverseTransaction({ transactionId, occurredOn: on, reason: "Engano" }, broker.key(), audit);
  await reverse(reversed);
  const available = async () => (await service.investmentLots(accountId)).transfers.map(row => [row.id, row.availableMinor]);
  assert.deepEqual(await available(), [[received, "10000"]]);
  await broker.refuses([
    ["valor acima da transferência", "CONFLICT", () => record({ ...buy, transferId: received, amountMinor: "10001" })],
    ...[reversed, returned, fromBroker].map(transferId => ["transferência que não financia compra", "CONFLICT", () => record({ ...buy, transferId, amountMinor: "100" })] as Parameters<typeof broker.refuses>[0][number]),
  ]);
  await record({ ...buy, transferId: received, amountMinor: "9000" });
  assert.deepEqual(await available(), [[received, "1000"]]);
  await record({ ...buy, transferId: received, amountMinor: "1000" });
  assert.deepEqual(await available(), []);
  await broker.refuses([["reverter transferência já usada", "CONFLICT", () => reverse(received)]]);
});

test("vendas, resgates e vencimentos respeitam saldo, ativo, carência e data contratada", async () => {
  const broker = await custody(), { record, buy, bondBuy, sell, lots } = broker;
  const first = await record(buy), second = await record({ ...buy, contractedOn: "2025-03-05" });
  const locked = { ...contract, lockUntil: "2025-05-10" };
  const bond = await record({ ...bondBuy, amountMinor: "20000", terms: locked });
  const redeem = (tradedOn: string, reason: "redemption" | "maturity", quantity = "10") => ({ ...sell([[bond, quantity, "21000"]]), reason, tradedOn });
  await broker.refuses([
    ["quantidade acima do lote", "VALIDATION_ERROR", () => record(sell([[first, "10.00000001", "100"]]))],
    ["mesmo lote duas vezes", "VALIDATION_ERROR", () => record(sell([[first, "1", "100"], [first, "1", "100"]]))],
    ["soma dos lotes diferente do total", "VALIDATION_ERROR", () => record({ ...sell([[first, "1", "100"]]), grossMinor: "101" })],
    ["lotes de ativos diferentes", "VALIDATION_ERROR", () => record(sell([[first, "1", "100"], [bond, "1", "100"]]))],
    ["negociação antes da compra", "VALIDATION_ERROR", () => record({ ...sell([[first, "1", "100"]]), tradedOn: "2025-03-09" })],
    ["negociação depois da liquidação", "VALIDATION_ERROR", () => record({ ...sell([[first, "1", "100"]]), tradedOn: "2025-03-11" })],
    ["custos acima do valor recebido", "VALIDATION_ERROR", () => record({ ...sell([[first, "1", "100"]]), feeMinor: "60", taxMinor: "41" })],
    ["lote inexistente", "VALIDATION_ERROR", () => record(sell([[crypto.randomUUID(), "1", "100"]]))],
    ["vencimento de ação", "VALIDATION_ERROR", () => record({ ...sell([[first, "10", "100"]]), reason: "maturity" })],
    ["resgate na carência", "VALIDATION_ERROR", () => record(redeem("2025-05-09", "redemption"), "2025-05-09")],
    ["vencimento antecipado", "VALIDATION_ERROR", () => record(redeem("2025-06-09", "maturity"), "2025-06-09")],
    ["vencimento parcial", "VALIDATION_ERROR", () => record(redeem("2025-06-10", "maturity", "9"), "2025-06-10")],
  ]);
  await record({ ...sell([[second, "10", "100"]]), feeMinor: "60", taxMinor: "40" });
  await broker.refuses([["lote encerrado", "VALIDATION_ERROR", () => record(sell([[second, "1", "100"]]))]]);
  await record(redeem("2025-05-10", "redemption", "5"), "2025-05-10");
  await record(redeem("2025-06-10", "maturity", "5"), "2025-06-10");
  const closed = (await lots()).find(lot => lot.id === bond)!;
  assert.deepEqual([closed.quantity, closed.costMinor, closed.realizedMinor], ["0", "0", String(21000 * 2 - 20000)]);
});

test("amortizações, avaliações e mudanças de contrato recusam valores ambíguos", async () => {
  const broker = await custody(), { record, buy, bondBuy, lots } = broker;
  const stock = await record(buy), bond = await record(bondBuy);
  const payment = { kind: "payment" as const, lotId: bond, tradedOn: on, grossMinor: "1000", principalMinor: "900", balanceAfterMinor: "9100", feeMinor: "0", taxMinor: "0" };
  const valuation = { kind: "valuation" as const, lotId: stock, basis: "market" as const, valueMinor: "12000", net: false, executable: true, useForWealth: true };
  const terms = { kind: "terms" as const, lotId: bond, reason: "Correção", liquidity: "Diária", immediate: true, terms: contract };
  await broker.refuses([
    ["pagamento sem valor", "VALIDATION_ERROR", () => record({ ...payment, grossMinor: "0", principalMinor: "0" })],
    ["principal acima do recebido", "VALIDATION_ERROR", () => record({ ...payment, principalMinor: "1001" })],
    ["principal acima do lote", "VALIDATION_ERROR", () => record({ ...payment, grossMinor: "10001", principalMinor: "10001" })],
    ["pagamento antes da contratação", "VALIDATION_ERROR", () => record({ ...payment, tradedOn: "2025-03-09" })],
    ["avaliação sem valor", "VALIDATION_ERROR", () => record({ ...valuation, valueMinor: undefined })],
    ["avaliação com dois valores", "VALIDATION_ERROR", () => record({ ...valuation, unitPrice: "1200" })],
    ["reajuste manual fora do patrimônio", "VALIDATION_ERROR", () => record({ ...valuation, basis: "manual", useForWealth: false })],
    ["avaliação de outro dia", "VALIDATION_ERROR", () => record({ ...valuation, observedAt: "2025-03-09T12:00:00Z" })],
    ["avaliação além do intervalo", "VALIDATION_ERROR", () => record({ ...valuation, valueMinor: undefined, unitPrice: "99999999999999999" })],
    ["contrato em ação", "VALIDATION_ERROR", () => record({ ...terms, lotId: stock })],
    ["mesma finalidade", "VALIDATION_ERROR", () => record({ kind: "reclassify", lotId: stock, quantity: "10", purpose: "strategic" })],
  ]);
  await record({ ...valuation, observedAt: `${on}T12:00:00Z` });
  await record(payment);
  await record(terms);
  const [share, title] = [(await lots()).find(lot => lot.id === stock)!, (await lots()).find(lot => lot.id === bond)!];
  assert.deepEqual([share.valueMinor, share.unrealizedMinor, share.market?.executable], ["12000", "2000", true]);
  assert.deepEqual([title.costMinor, title.valueMinor, title.interestMinor, title.liquidity, title.immediate], ["9100", "9100", "100", "Diária", true]);
});

test("mover o lote inteiro para a reserva não o divide e a liquidez imediata respeita a carência", async () => {
  const broker = await custody(), { service, accountId, record, bondBuy, lots } = broker;
  const lockUntil = "2025-04-10";
  const lotId = await record({ ...bondBuy, immediate: true, terms: { ...contract, lockUntil } });
  await record({ kind: "reclassify", lotId, quantity: "10", purpose: "reserve" });
  assert.deepEqual((await lots()).map(lot => [lot.id, lot.purpose, lot.quantity]), [[lotId, "reserve", "10"]]);
  const portfolio = async (to: string) => (await service.monthlySummary("2025-03-01", to)).investments!.portfolio;
  assert.equal((await portfolio("2025-04-09")).immediateMinor, "0");
  const released = await portfolio(lockUntil);
  assert.equal(released.immediateMinor, "10000");
  assert.deepEqual([released.reserve.amountMinor, released.reserve.gainMinor, released.strategic.amountMinor], ["10000", "0", "0"]);
  assert.equal((await service.investmentLots(accountId)).immediateMinor, "10000");
});

test("posições e reserva recusam dados que contradizem a conta, os lotes ou a versão atual", async () => {
  const broker = await custody(), { service, accountId, record, buy } = broker;
  const bank = await broker.account("checking", { openingDate: "2025-01-01" }), home = await broker.category("Casa"), salary = await broker.category("Salário", "income"), archived = await broker.category("Antiga");
  broker.repository.categories.get(archived)!.isArchived = true;
  const opened = await broker.broker({ openingDate: "2025-01-01", openingInvestments: { fixed_income: "10000" } });
  const position = { accountId: opened, referenceOn: "2025-02-01", cashMinor: "0", byCategory: { fixed_income: "6000" }, purpose: { reserveByCategory: { fixed_income: "4000" } } };
  const save = (change: object = {}) => service.recordInvestmentPosition({ ...position, ...change }, broker.key(), "manual");
  const move = (change: object = {}) => service.reclassifyInvestmentPosition({ accountId: opened, referenceOn: "2025-01-01", expectedPositionId: null, category: "fixed_income",
    fromPurpose: "strategic", toPurpose: "reserve", amountMinor: "1000", ...change }, broker.key(), "manual");
  const opening = { referenceOn: "2025-01-01", usesOpeningCash: true };
  await record(buy);
  await broker.refuses([
    ["liquidez sem reserva", "VALIDATION_ERROR", () => save({ purpose: { reserveByCategory: { fixed_income: "4000" }, liquidity: { stocks: "D+2" } } })],
    ["principal líquido em posição incompleta", "VALIDATION_ERROR", () => save({ purpose: { reserveByCategory: {}, strategicNetPrincipalMinor: "1" } })],
    ["abertura com total diferente", "CONFLICT", () => save({ ...opening, byCategory: { fixed_income: "5999" } })],
    ["abertura com caixa diferente", "CONFLICT", () => save({ ...opening, cashMinor: "1" })],
    ["posição na data dos lotes", "CONFLICT", () => save({ accountId, referenceOn: on })],
    ["mover em conta corrente", "INVALID_ACCOUNT_TYPE", () => move({ accountId: bank })],
    ["mover com lotes", "CONFLICT", () => move({ accountId })],
    ["mover acima do saldo", "VALIDATION_ERROR", () => move({ amountMinor: "10001" })],
    ["mover em outra data", "CONFLICT", () => move({ referenceOn: "2025-01-02" })],
    ["devolver o que não está na reserva", "VALIDATION_ERROR", () => move({ fromPurpose: "reserve", toPurpose: "strategic" })],
    ["histórico de conta corrente", "INVALID_ACCOUNT_TYPE", () => service.investmentPositionHistory(bank)],
    ["reserva inicial acima do aplicado", "VALIDATION_ERROR", () => broker.broker({ openingInvestments: { stocks: "10" }, openingReserveByCategory: { stocks: "11" } })],
    ["reserva inicial sem valores aplicados", "VALIDATION_ERROR", () => broker.broker({ openingReserveByCategory: { stocks: "11" } })],
    ...[salary, archived, crypto.randomUUID()].map(category => ["despesa essencial inválida", "VALIDATION_ERROR", () =>
      service.configureReserve({ version: null, goalMinor: "1", essentialCategoryIds: [home, category] }, broker.key(), "manual")] as Parameters<typeof broker.refuses>[0][number]),
  ]);
  const latest = await save();
  await save({ referenceOn: "2025-01-15" });
  await broker.refuses([
    ["mover a partir de posição antiga", "CONFLICT", () => move()],
    ["omitir a finalidade já informada", "VALIDATION_ERROR", () => save({ referenceOn: "2025-02-02", purpose: undefined })],
    ["trocar extrato por caixa de abertura", "CONFLICT", () => save({ ...opening, referenceOn: "2025-02-01", replacesId: latest })],
  ]);
  await move({ referenceOn: "2025-02-01", expectedPositionId: latest, amountMinor: "6000" });
  const [current] = await service.investmentPositionHistory(opened);
  assert.deepEqual([current!.referenceOn, current!.byCategory.fixed_income, current!.purpose?.reserveByCategory.fixed_income], ["2025-02-01", "0", "10000"]);
});
