import assert from "node:assert/strict";
import test, { after, before, describe, type TestContext } from "node:test";
import { openApi } from "./test-api";
import { createFinanceRepository, type FinanceScope } from "@finance/db";
import { createTestSchema, testDatabaseUrl } from "@finance/db/testing";
import { FinanceService } from "@finance/domain";

describe("credit card API on PostgreSQL", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  let sequence = 0;
  let scope: FinanceScope;
  before(async () => {
    database = await createTestSchema();
    const { rows: [space] } = await database.pool.query("SELECT id FROM financial_spaces");
    scope = { spaceId: space.id, actor: "maintenance" };
  });
  after(() => database.close());

  /** The API over PostgreSQL, a checking account and a card. A negative `legacyDebt` arrives later, so no statement holds it. */
  async function openCard(t: TestContext, { openingDate = "2026-10-01", openingBalanceMinor = 0n, legacyDebt }: { openingDate?: string; openingBalanceMinor?: bigint; legacyDebt?: string } = {}) {
    const service = new FinanceService(createFinanceRepository(database.db, scope)), prefix = `card-${++sequence}`;
    const { post } = openApi(t, { service });
    const bank = await service.createAccount({ name: "Conta", type: "checking", currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null }, `${prefix}-bank`);
    const card = await service.createAccount({ name: "Cartão", type: "credit_card", currency: "BRL", openingBalanceMinor, openingDate, institutionId: null,
      cardSettings: { creditLimitMinor: null, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, `${prefix}-card`);
    if (legacyDebt) await service.correctOpeningBalance({ accountId: card, expectedOpeningBalanceMinor: "0", openingBalanceMinor: legacyDebt, reason: "Dívida anterior" }, `${prefix}-debt`);
    const buy = (occurredOn: string, totalAmountMinor: string, installmentCount = 1) => post("transactions/credit-purchase", {
      occurredOn, description: "Compra", cardAccountId: card, totalAmountMinor, installmentCount, allocations: [{ categoryId: null, amountMinor: totalAmountMinor }],
    });
    const statement = (cycleStartOn: string, closingOn: string) => service.createStatement({ cardAccountId: card, cycleStartOn, closingOn, dueOn: `${closingOn.slice(0, 8)}28` });
    const allocate = (input: object, key: string) => post("statements/opening-debt", { cardAccountId: card, amountMinor: "80000", confirmsOutstandingDebt: true, ...input }, { key: `${prefix}-${key}` });
    const billed = async (id: string) => (await service.statementDetail(id)).billedMinor;
    return { service, post, bank, card, buy, statement, allocate, billed, prefix };
  }

  test("installments, the opening debt and partial payments settle the statement and lock its cycle", async t => {
    const { service, post, bank, card, buy } = await openCard(t, { openingDate: "2026-10-20", openingBalanceMinor: -10000n });
    const purchase = await buy("2026-10-25", "100000", 3);
    assert.equal(purchase.status, 201, purchase.text);
    assert.deepEqual(purchase.body.data.value.items.map((item: { amountMinor: string }) => item.amountMinor), ["33333", "33333", "33334"]);
    const { statementId } = purchase.body.data.value.items[0];
    assert.equal((await service.statementDetail(statementId)).remainingMinor, 43333n);
    assert.equal(await service.accountBalance(card), -110000n);

    assert.equal((await post("statements/close", { statementId })).status, 200);
    const pay = (amountMinor: string) => post("statements/payment", { occurredOn: "2026-11-28", description: "Fatura", statementId, fromAccountId: bank, amountMinor });
    assert.equal((await pay("40000")).status, 201);
    assert.equal((await service.statementDetail(statementId)).remainingMinor, 3333n);
    assert.equal((await pay("3334")).status, 422);
    assert.equal((await pay("3333")).status, 201);
    assert.equal((await service.statementDetail(statementId)).status, "paid");
    assert.deepEqual([await service.accountBalance(card), await service.accountBalance(bank)], [-66667n, 56667n]);
    const late = await buy("2026-11-01", "1000");
    assert.deepEqual([late.status, late.body.error], [409, { code: "CONFLICT", message: "Não é possível alterar uma fatura fechada" }]);
  });

  test("two clicks on a statement adjustment record a single charge", async t => {
    const { post, card, statement, billed, prefix } = await openCard(t);
    const { id: statementId } = await statement("2026-10-20", "2026-11-20");
    const adjust = () => post("statements/adjustment", { occurredOn: "2026-11-01", description: "Diferença", cardAccountId: card, statementId, amountMinor: "30000", confirmsUnrecordedDebt: true }, { key: `${prefix}-adjust` });
    const results = await Promise.all([adjust(), adjust()]);
    assert.deepEqual(results.map(row => row.status), [201, 201]);
    assert.deepEqual(results.map(row => row.body.data.replayed).sort(), [false, true]);
    assert.equal(results[0]!.body.data.value.allocations[0].categoryName, "Ajuste de fatura");
    assert.equal(await billed(statementId), 30000n);
  });

  test("concurrent requests link the opening debt to one statement only", async t => {
    const { service, card, statement, allocate, billed } = await openCard(t, { legacyDebt: "-80000" });
    const candidates = [(await statement("2026-10-20", "2026-11-20")).id, (await statement("2026-11-20", "2026-12-20")).id];
    const results = await Promise.all(candidates.map((statementId, index) => allocate({ statementId }, `race-${index}`)));
    assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
    const winner = results.findIndex(row => row.status === 200);
    assert.equal((await allocate({ statementId: candidates[winner] }, `race-${winner}`)).status, 200, "a repetição devolve o mesmo vínculo");
    assert.deepEqual([await billed(candidates[winner]!), await billed(candidates[1 - winner]!)], [80000n, 0n]);
    assert.equal(await service.accountBalance(card), -80000n);
  });

  test("moving the opening debt to a closed statement needs a reason, runs once and is then locked by its payment", async t => {
    const { service, bank, buy, statement, allocate, billed, prefix } = await openCard(t, { legacyDebt: "-80000" });
    const december = (await buy("2026-11-26", "2500")).body.data.value.items[0].statementId as string;
    const november = (await statement("2026-10-20", "2026-11-20")).id;
    assert.equal((await allocate({ statementId: december }, "first")).status, 200);
    await service.closeStatement(november, `${prefix}-close`);
    const move = { sourceStatementId: december, statementId: november, reason: "Pertence a novembro" };
    assert.equal((await allocate({ ...move, reason: undefined }, "no-reason")).status, 409);
    assert.equal((await allocate({ ...move, statementId: undefined }, "no-target")).status, 400);
    const results = await Promise.all([allocate(move, "move"), allocate(move, "move")]);
    assert.deepEqual(results.map(row => [row.status, row.body.data?.id]), [[200, november], [200, november]]);
    assert.equal((await allocate(move, "stale")).status, 409);
    assert.deepEqual([await billed(november), await billed(december)], [80000n, 2500n]);
    const { rows: [claim] } = await database.pool.query("SELECT result FROM idempotency_claims WHERE key = $1", [`${prefix}-move`]);
    assert.deepEqual([claim.result.reason, claim.result.sourceStatementId], [move.reason, december]);

    await service.payStatement({ occurredOn: "2026-11-28", description: "Fatura", source: "manual", reviewStatus: "confirmed", statementId: november, fromAccountId: bank, amountMinor: "10000" }, `${prefix}-pay`);
    await assert.rejects(database.pool.query("UPDATE card_statements SET opening_debt_minor = NULL WHERE id = $1", [november]), { code: "23514" });
  });
});
