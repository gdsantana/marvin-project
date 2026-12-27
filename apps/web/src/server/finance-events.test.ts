import assert from "node:assert/strict";
import test from "node:test";
import { createFinanceEventStream, financeRevision, notifyFinanceChanges, subscribeFinanceChanges, withFinanceNotifications } from "./finance-events";

test("successful mutations notify subscribers, including when response enrichment fails", async () => {
  let notifications = 0;
  const unsubscribe = subscribeFinanceChanges(() => { notifications++; });
  const service = withFinanceNotifications({
    async createIncome() { return { value: { id: "1" }, replayed: false }; },
    async transactionHistory() { throw new Error("read failed"); },
    async previewTransaction() { return {}; },
    async createExpense() { throw new Error("write failed"); },
  });
  try {
    await service.previewTransaction();
    await assert.rejects(service.createExpense());
    assert.equal(notifications, 0);
    await service.createIncome();
    await assert.rejects(service.transactionHistory());
    assert.equal(notifications, 1);
  } finally { unsubscribe(); }
  notifyFinanceChanges();
  assert.equal(notifications, 1);
});

test("one broken subscriber does not prevent other notifications", () => {
  let notifications = 0;
  const removeBroken = subscribeFinanceChanges(() => { throw new Error("disconnected"); });
  const removeGood = subscribeFinanceChanges(() => { notifications++; });
  try { notifyFinanceChanges(); assert.equal(notifications, 1); }
  finally { removeBroken(); removeGood(); }
});

test("SSE streams generic change events and closes on disconnect", async () => {
  const abort = new AbortController();
  const stream = createFinanceEventStream(abort.signal, async () => ({}));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const revision = financeRevision();
  assert.equal(decoder.decode((await reader.read()).value), `: connected\n\nevent: revision\ndata: ${revision}\n\n`);
  notifyFinanceChanges();
  assert.notEqual(financeRevision(), revision);
  assert.equal(decoder.decode((await reader.read()).value), "event: finance-changed\ndata: {}\n\n");
  abort.abort();
  assert.equal((await reader.read()).done, true);
});
