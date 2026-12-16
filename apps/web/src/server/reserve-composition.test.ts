import assert from "node:assert/strict";
import test from "node:test";
import { FinanceService } from "@finance/domain";
import { MemoryRepository } from "@finance/domain/memory";
import { financeMutation } from "../lib/finance-api";

test("API reclassifica abertura e posição vigente de modo idempotente e preserva a composição", async () => {
  const repo = new MemoryRepository();
  const service = new FinanceService(repo);
  const institutionId = await service.createInstitution({ name: "Banco" }, "bank");
  const referenceOn = "2025-02-01";
  const account = { institutionId, name: "Investimentos", type: "investment", currency: "BRL", openingDate: referenceOn,
    openingBalanceMinor: "10500", openingInvestments: { fixed_income: "1696187", stocks: "20000" } };
  const post = (route: string, input: unknown, key: string) => financeMutation(service, route, input,
    new Headers({ "idempotency-key": key }), "mcp");
  const created = await post("accounts", account, "open");
  assert.equal(created.status, 201);
  const accountId = (await created.json()).data.id;
  const route = "investments/positions/reclassify";
  const move = { accountId, referenceOn, expectedPositionId: null, category: "fixed_income", amountMinor: "1696187",
    fromPurpose: "strategic", toPurpose: "reserve", liquidity: "D+1" };
  assert.equal((await post(route, move, "")).status, 400);
  assert.equal((await post(route, { ...move, amountMinor: "1696188" }, "over")).status, 422);
  assert.equal((await post(route, { ...move, toPurpose: "strategic" }, "same")).status, 400);
  const first = await post(route, move, "classify");
  assert.equal(first.status, 201);
  const expectedPositionId = (await first.json()).data.id;
  assert.equal((await (await post(route, move, "classify")).json()).data.id, expectedPositionId);
  assert.equal((await post(route, move, "stale")).status, 409);
  assert.equal((await post(route, { ...move, amountMinor: "5" }, "classify")).status, 409);
  const [position] = await service.investmentPositionHistory(accountId);
  assert.equal(position.source, "hermes");
  assert.equal(position.cashMinor, "10500");
  assert.equal(position.byCategory.stocks, "20000");
  assert.equal(position.byCategory.fixed_income, "0");
  assert.equal(position.purpose?.reserveByCategory.fixed_income, "1696187");
  assert.equal(position.totalMinor, "1726687");
  const back = { ...move, expectedPositionId, fromPurpose: "reserve", toPurpose: "strategic", liquidity: undefined };
  assert.equal((await post(route, { ...back, amountMinor: "100" }, "partial")).status, 201);
  const [partial] = await service.investmentPositionHistory(accountId);
  assert.equal(partial.purpose?.liquidity?.fixed_income, "D+1");
  assert.equal(partial.byCategory.fixed_income, "100");
  assert.equal((await post(route, { ...back, expectedPositionId: partial.id, amountMinor: "1696087" }, "rest")).status, 201);
  const [restored] = await service.investmentPositionHistory(accountId);
  assert.equal(restored.totalMinor, position.totalMinor);
  assert.deepEqual(restored.purpose?.reserveByCategory, {});
  assert.deepEqual(restored.purpose?.liquidity, {});
  assert.equal(repo.transactions.size, 0);
  assert.equal(repo.entries.length, 0);
  assert.equal((await post("accounts", { ...account, openingReserveByCategory: { crypto: "1" } }, "bad")).status, 422);
  assert.equal(repo.accounts.size, 1);
  const split = { ...account, openingReserveByCategory: { fixed_income: "10000" } };
  assert.equal((await post("accounts", split, "split")).status, 201);
  assert.equal((await post("accounts", split, "split")).status, 201);
  assert.equal(repo.accounts.size, 2);
  const summary = (await service.monthlySummary(referenceOn, referenceOn)).investments!;
  assert.equal(summary.portfolio.reserve.amountMinor, "10000");
  assert.equal(summary.financialWealthMinor, "3453374");
});
