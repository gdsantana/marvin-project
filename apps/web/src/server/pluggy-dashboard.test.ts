import assert from "node:assert/strict";
import test from "node:test";
import { createPluggyDashboardReader, supportsPluggyRange } from "./pluggy/dashboard";
import type { PluggyAccount, PluggyItem, PluggyTransaction } from "./pluggy/client";

const connection = { id: "0cc09f04-e3b9-43ad-a3de-6af475275b69", itemId: "1fb32f6b-3895-42a7-a040-02bb2eb4f730", name: "Banco" };
const account: PluggyAccount = { externalAccountId: "e6a5c805-ada1-4108-a114-b57a8ff43b13", name: "Conta", type: "bank", currency: "BRL", balanceMinor: "5250", collectedAt: "2026-12-05T06:00:00Z" };
const transaction: PluggyTransaction = {
  id: "336fdc4d-4ce7-4363-875b-c981b3c17795", amountMinor: "-150", bookedOn: "2026-11-30", occurredOn: "2026-11-29",
  occurredAt: null, description: "Compra sintética", kind: "expense", status: "posted",
  externalAccountId: account.externalAccountId, providerId: "provider", createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z", category: null, merchantName: null, paymentMethod: null, billId: null,
};
const credentials = { clientId: connection.id, clientSecret: "synthetic" };
const range = { from: "2026-11-01", to: "2026-11-30" };
const active: PluggyItem = { id: connection.itemId, status: "active", lastCollectedAt: account.collectedAt, consentExpiresAt: null, partial: false };

test("Pluggy dashboard coalesces requests and refreshes authorization without rereading a generation", async () => {
  let time = Date.parse("2026-12-05T07:00:00Z");
  let itemReads = 0;
  let transactionReads = 0;
  let item = active;
  const read = createPluggyDashboardReader({
    getItem: async () => { itemReads++; return item; },
    listAccounts: async () => [account],
    listTransactions: async () => { transactionReads++; return { transactions: [transaction, { ...transaction, bookedOn: "2026-12-01" }], rejected: [] }; },
  }, () => new Date(time));
  const fetch = (revision = 1) => read({ spaceId: "space", userId: "test" }, revision, credentials, [connection], range);
  const [a, b] = await Promise.all([fetch(), fetch()]);
  assert.deepEqual(a, b);
  assert.equal(a.source, "pluggy");
  assert.equal(a.coverage, "unknown");
  assert.equal(a.accounts[0]?.transactions.length, 1);
  assert.equal(Object.hasOwn(a.accounts[0]!.transactions[0]!, "providerId"), false);
  time += 61_000;
  await fetch();
  assert.equal(itemReads, 2);
  assert.equal(transactionReads, 1);
  item = { ...active, status: "expired" };
  time += 61_000;
  const expired = await fetch();
  assert.equal(expired.coverage, "unavailable");
  assert.equal(expired.connections[0]?.status, "expired");
  assert.deepEqual(expired.accounts, []);
  item = active;
  await fetch(2);
  assert.equal(transactionReads, 2);
});

test("Pluggy dashboard reports failed account coverage and preserves selected period", async () => {
  const now = new Date("2026-12-05T07:00:00Z");
  assert.equal(supportsPluggyRange(range, now), true);
  assert.equal(supportsPluggyRange({ from: "2026-01-01", to: "2026-12-31" }, now), false);
  const read = createPluggyDashboardReader({
    getItem: async () => active,
    listAccounts: async () => [account],
    listTransactions: async () => { throw new Error("unavailable"); },
  }, () => now);
  const result = await read({ spaceId: "space", userId: "test" }, 1, credentials, [connection], range);
  assert.equal(result.from, range.from);
  assert.equal(result.to, range.to);
  assert.equal(result.coverage, "unavailable");
  assert.equal(result.accounts[0]?.balanceMinor, null);
});

test("Pluggy overview uses provider categories and handles sandbox card signs without counting transfers", async () => {
  const now = new Date("2026-12-05T07:00:00Z");
  const card: PluggyAccount = { ...account, type: "credit_card", balanceMinor: "-1000" };
  const income = { ...transaction, kind: "unknown", categoryId: "01010000", category: "Salary", amountMinor: "12000" } as const;
  const spending = { ...transaction, kind: "unknown", categoryId: "17000000", category: "Housing", amountMinor: "-2500" } as const;
  const transfer = { ...spending, categoryId: "05010000", amountMinor: "-7000" } as const;
  const cardPurchase = { ...spending, categoryId: "09020000", category: "Streaming", amountMinor: "500" } as const;
  const refund = { ...cardPurchase, kind: "refund", amountMinor: "100" } as const;
  const cardPayment = { ...cardPurchase, kind: "statement_payment", amountMinor: "2500" } as const;
  const read = createPluggyDashboardReader({
    getItem: async (_, itemId) => ({ ...active, isSandbox: itemId === connection.itemId }),
    listAccounts: async () => [account, card],
    listTransactions: async (_, selected) => ({ rejected: [], transactions: selected.type === "bank"
      ? [income, spending, transfer, { ...spending, status: "pending" }]
      : [{ ...cardPurchase, status: "open_bill" }, refund, cardPayment] }),
  }, () => now);
  const result = await read({ spaceId: "space", userId: "test" }, 1, credentials, [connection], range);
  assert.deepEqual(result.overview?.categories, [
    { name: "Housing", expenseMinor: "2500" }, { name: "Streaming", expenseMinor: "400" },
  ]);
  assert.equal(result.overview?.balanceMinor, "4250");
  assert.equal(result.overview?.incomeMinor, "12000");
  assert.equal(result.overview?.resultMinor, "9100");
  assert.deepEqual(result.overview?.daily.at(-1), { day: range.to, incomeMinor: "12000", expenseMinor: "2900" });
  const live = await read({ spaceId: "space", userId: "test" }, 2, credentials, [{ ...connection, itemId: "live-item" }], range);
  assert.equal(live.accounts[1]?.transactions[0]?.kind, "unknown");
  assert.equal(result.accounts[1]?.transactions[0]?.amountMinor, "-500");
});
