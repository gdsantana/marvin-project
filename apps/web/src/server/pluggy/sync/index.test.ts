import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluggyTransaction } from "../client";
import { runPluggySync } from "./index";

type Dependencies = Parameters<typeof runPluggySync>[0];
type Repository = Dependencies["repository"];
type Run = NonNullable<Awaited<ReturnType<Repository["finishRun"]>>>;

const now = new Date("2026-12-06T02:00:00Z");
const settings = { userId: "owner", reconciliationEnabled: true, revision: 4, fromOn: "2026-11-01" };
const connection = { id: "connection", itemId: "item", name: "Banco teste" };
const link = { id: "link", userId: settings.userId, connectionId: connection.id, externalAccountId: "external", accountId: "local", checkpointAt: null };
const account = { externalAccountId: link.externalAccountId, name: "Conta teste", type: "bank" as const, currency: "BRL" as const, balanceMinor: "1000", collectedAt: null };
const transaction: PluggyTransaction = {
  id: "external-tx",
  externalAccountId: link.externalAccountId,
  bookedOn: "2026-12-05",
  occurredOn: null,
  occurredAt: null,
  description: "Loja 000.000.000-00",
  amountMinor: "-12000",
  kind: "expense",
  status: "posted",
  providerId: null,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  category: null,
  merchantName: null,
  paymentMethod: null,
  billId: null,
};

function harness() {
  const started: Parameters<Repository["startRun"]>[] = [];
  const finished: Parameters<Repository["finishRun"]>[] = [];
  const saved: Parameters<Repository["saveAccountSync"]>[] = [];
  const released: Parameters<Repository["releaseConnection"]>[] = [];
  const readFilters: Parameters<Dependencies["client"]["listTransactions"]>[2][] = [];
  const run: Run = {
    userId: settings.userId, requestId: "test-run", scheduledOn: "2026-12-05",
    revision: settings.revision, status: "in_progress", leaseToken: "run-lease",
    leaseExpiresAt: now, finishedAt: null, retrieved: 0, pending: 0,
  };
  const dependencies: Dependencies = {
    credentials: () => ({ clientId: "client", clientSecret: "mock" }),
    service: {
      async transactionHistory() { return []; },
    },
    client: {
      async getItem() { return { id: connection.itemId, status: "active", partial: false, consentExpiresAt: null, lastCollectedAt: now.toISOString() }; },
      async listAccounts() { return [account]; },
      async listTransactions(_credentials, _account, filter) {
        readFilters.push(filter);
        return [transaction];
      },
    },
    repository: {
      async startRun(...args) {
        started.push(args);
        return { status: "claimed", run };
      },
      async finishRun(...args) {
        finished.push(args);
        return { ...run, ...args[3], finishedAt: now };
      },
      async listConnections() { return [connection]; },
      async listAccountLinks() { return [link]; },
      async listAccountObservationsForSync() { return []; },
      async countPendingObservations() { return 0; },
      async claimConnection() { return "connection-lease"; },
      async releaseConnection(...args) { released.push(args); },
      async saveAccountSync(...args) { saved.push(args); return true; },
    },
  };
  return { dependencies, started, finished, saved, released, readFilters, run };
}

test("schedules by São Paulo civil day and writes evidence with a complete account checkpoint", async () => {
  const { dependencies, started, saved, readFilters, released } = harness();
  const result = await runPluggySync(dependencies, settings, { requestId: "request", scheduled: true }, { now: () => now });
  assert.deepEqual(started, [["owner", 4, "request", "2026-12-05"]]);
  assert.deepEqual(readFilters, [{ from: "2026-11-01", to: "2026-12-05" }]);
  assert.equal(result.status, "succeeded");
  assert.equal(result.retrieved, 1);
  assert.equal(saved[0][4][0].description, "Loja [documento]");
  assert.equal(saved[0][4][0].state, "missing_local");
  assert.match(saved[0][4][0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(saved[0][5], now);
  assert.deepEqual(released, [["owner", "connection", "connection-lease"]]);
});

test("uses overlapping creation checkpoints and re-reads previously pending IDs", async () => {
  const { dependencies, readFilters } = harness();
  const previous = new Date("2026-12-05T07:00:00Z");
  dependencies.repository.listAccountLinks = async () => [{ ...link, checkpointAt: previous }];
  dependencies.repository.countPendingObservations = async () => 1;
  dependencies.repository.listAccountObservationsForSync = async (...scope) => {
    assert.deepEqual(scope, ["owner", "connection", "external", 500]);
    return [{
    id: "saved", userId: settings.userId, connectionId: connection.id, accountId: link.accountId, externalAccountId: link.externalAccountId,
    externalTransactionId: "older", bookedOn: "2026-12-03", occurredOn: null, occurredAt: null, observedAt: previous,
    amountMinor: -100n, description: "Pendente", kind: "unknown", status: "pending", state: "unmatched", fingerprint: "test",
    version: 1, proposalContext: null, linkedTransactionId: null, candidates: [],
    }];
  };
  const result = await runPluggySync(dependencies, settings, { requestId: "manual", scheduled: false }, { now: () => now });
  assert.deepEqual(readFilters, [{ createdAtFrom: "2026-12-02T07:00:00.000Z" }, { ids: ["older"] }]);
  assert.equal(result.pending, 1);
});

test("continues other accounts and never advances the failed account checkpoint", async () => {
  const { dependencies, saved, finished } = harness();
  dependencies.repository.listAccountLinks = async () => [link, { ...link, id: "second", externalAccountId: "second-external", accountId: "second-local" }];
  dependencies.client.listAccounts = async () => [account, { ...account, externalAccountId: "second-external" }];
  dependencies.client.listTransactions = async (_credentials, target) => {
    if (target.externalAccountId === link.externalAccountId) throw new Error("failed page");
    return [{ ...transaction, externalAccountId: target.externalAccountId }];
  };
  const result = await runPluggySync(dependencies, settings, { requestId: "manual", scheduled: false }, { now: () => now });
  assert.equal(result.status, "partial");
  assert.deepEqual(saved.map(args => args[3].externalAccountId), ["second-external"]);
  assert.equal(finished[0][3].retrieved, 1);
});

test("a replay and a paused run do not access provider credentials", async () => {
  const { dependencies, run } = harness();
  dependencies.credentials = () => { throw new Error("credentials accessed"); };
  dependencies.repository.startRun = async () => ({ status: "existing", run: { ...run, status: "succeeded", finishedAt: now, retrieved: 2 } });
  assert.equal((await runPluggySync(dependencies, settings, { requestId: "replay", scheduled: true })).retrieved, 2);
  assert.equal((await runPluggySync(dependencies, { ...settings, reconciliationEnabled: false }, { requestId: "paused", scheduled: true })).status, "paused");
});
