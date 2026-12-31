import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluggyTransaction } from "../client";
import { DomainError } from "@finance/domain";
import { runPluggySync } from "./index";

type Dependencies = Parameters<typeof runPluggySync>[0];
type Repository = Dependencies["repository"];
type Run = NonNullable<Awaited<ReturnType<Repository["finishRun"]>>>;

const now = new Date("2026-12-06T02:00:00Z");
const settings = { userId: "owner", reconciliationEnabled: true, revision: 4, fromOn: "2026-11-01" };
const connection = { id: "connection", itemId: "item", name: "Banco teste" };
const link = { id: "link", userId: settings.userId, connectionId: connection.id, externalAccountId: "external", accountId: "local", checkpointAt: null, unreadable: [] };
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
      async transactionsById() { return []; },
    },
    client: {
      async getItem() { return { id: connection.itemId, status: "active", partial: false, consentExpiresAt: null, lastCollectedAt: now.toISOString() }; },
      async listAccounts() { return [account]; },
      async listTransactions(_credentials, _account, filter) {
        readFilters.push(filter);
        return { transactions: [transaction], rejected: [] };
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
      async listRefundedTransactionIds() { return []; },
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
  assert.equal(saved[0][4][0].values.description, "Loja [documento]");
  assert.equal(saved[0][4][0].values.state, "missing_local");
  assert.match(saved[0][4][0].values.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(saved[0][5], now);
  assert.deepEqual(released, [["owner", "connection", "connection-lease"]]);
});

test("after the first run reads by date and by creation, and re-reads known IDs", async () => {
  const { dependencies, readFilters } = harness();
  const previous = new Date("2026-12-05T07:00:00Z");
  dependencies.repository.listAccountLinks = async () => [{ ...link, checkpointAt: previous }];
  dependencies.repository.countPendingObservations = async () => 1;
  dependencies.repository.listAccountObservationsForSync = async () => {
    return [{
    id: "saved", userId: settings.userId, connectionId: connection.id, accountId: link.accountId, externalAccountId: link.externalAccountId,
    externalTransactionId: "older", bookedOn: "2026-12-03", occurredOn: null, occurredAt: null, observedAt: previous,
    amountMinor: -100n, description: "Pendente", kind: "unknown", status: "pending", state: "unmatched", fingerprint: "test",
    version: 1, providerId: null, removedAt: null, deferredUntil: null, proposalContext: null, linkedTransactionId: null, candidates: [],
    }];
  };
  const result = await runPluggySync(dependencies, settings, { requestId: "manual", scheduled: false }, { now: () => now });
  assert.deepEqual(readFilters, [{ from: "2026-11-28", to: "2026-12-05" }, { createdAtFrom: "2026-12-02T07:00:00.000Z" }, { ids: ["older"] }]);
  assert.equal(result.pending, 1);
});

test("continues other accounts and never advances the failed account checkpoint", async () => {
  const { dependencies, saved, finished } = harness();
  dependencies.repository.listAccountLinks = async () => [link, { ...link, id: "second", externalAccountId: "second-external", accountId: "second-local" }];
  dependencies.client.listAccounts = async () => [account, { ...account, externalAccountId: "second-external" }];
  dependencies.client.listTransactions = async (_credentials, target) => {
    if (target.externalAccountId === link.externalAccountId) throw new Error("failed page");
    return { transactions: [{ ...transaction, externalAccountId: target.externalAccountId }], rejected: [] };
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

test("an incomplete collection keeps what it read but never moves the checkpoint", async () => {
  for (const change of [{ partial: true, status: "attention" }, { status: "attention" }] as const) {
    const { dependencies, saved } = harness();
    const item = await dependencies.client.getItem({ clientId: "", clientSecret: "" }, "");
    dependencies.client.getItem = async () => ({ ...item, ...change });
    const result = await runPluggySync(dependencies, settings, { requestId: "partial", scheduled: false }, { now: () => now });
    assert.deepEqual([result.status, saved[0]![4].length, saved[0]![5]], ["partial", 1, null]);
  }
});

test("a run without linked accounts is not a success, and an empty first answer is read again", async () => {
  const { dependencies, saved } = harness();
  dependencies.client.listTransactions = async () => ({ transactions: [], rejected: [] });
  assert.equal((await runPluggySync(dependencies, settings, { requestId: "empty", scheduled: false }, { now: () => now })).status, "succeeded");
  assert.equal(saved[0]![5], null);
  dependencies.repository.listAccountLinks = async () => [];
  assert.equal((await runPluggySync(dependencies, settings, { requestId: "unlinked", scheduled: false }, { now: () => now })).status, "failed");
});

test("movements of a replaced connection wait for a complete collection, survive an unreadable entry and never count as a first answer", async () => {
  type Row = Awaited<ReturnType<Repository["listAccountObservationsForSync"]>>[number];
  type Entry = Awaited<ReturnType<Dependencies["service"]["transactionsById"]>>[number];
  const old = (id: string, linkedTransactionId: string, change: Partial<Row> = {}): Row => ({
    id, userId: settings.userId, connectionId: connection.id, externalAccountId: "old-account", externalTransactionId: `old-${id}`, accountId: link.accountId,
    providerId: null, bookedOn: "2026-11-20", occurredOn: "2026-11-20", occurredAt: null, observedAt: now, amountMinor: -12000n, description: "Loja antiga", kind: "expense",
    status: "posted", state: "resolved", fingerprint: "test", version: 1, proposalContext: null, linkedTransactionId, candidates: [], removedAt: null, deferredUntil: null, ...change,
  });
  const entry = (id: string, kind: Entry["kind"]) => ({
    id, kind, occurredOn: "2026-11-20", description: "Loja antiga", counterpartyName: null, paymentMethod: "debit", reversedByTransactionIds: [], reversalOfTransactionId: null, allocations: [],
    entries: [{ id, transactionId: id, accountId: link.accountId, accountName: "Conta", accountType: "checking", currency: "BRL", amountMinor: -12000n }],
  }) as unknown as Entry;
  const nearer = ["n1", "n2", "n3", "n4", "n5", "n6"];
  const { dependencies, saved } = harness();
  dependencies.repository.listAccountObservationsForSync = async () => [old("a", "entry"), old("b", "transfer"), old("c", "archived"), ...nearer.map(id => old(id, id, { bookedOn: "2026-12-01" }))];
  dependencies.service.transactionsById = async ids => {
    if (ids.includes("archived")) throw new DomainError("NOT_FOUND", "Conta arquivada");
    return ids.map(id => entry(id, id === "transfer" ? "transfer" : "expense"));
  };
  const item = await dependencies.client.getItem({ clientId: "", clientSecret: "" }, "");
  const run = (requestId: string) => runPluggySync(dependencies, settings, { requestId, scheduled: false }, { now: () => now });

  dependencies.client.getItem = async () => ({ ...item, status: "attention" });
  await run("partial");
  assert.deepEqual(saved[0]![4], [], "pode ser uma das movimentações da conexão antiga");
  dependencies.client.getItem = async () => item;
  await run("complete");
  assert.deepEqual(saved[1]![4].map(({ values }) => [values.state, values.candidates?.map(row => row.transactionId)]), [["possible_duplicate", [...nearer, "entry"]]], "a transferência não serve para uma despesa, e nenhum lançamento possível fica escondido");
  dependencies.client.listTransactions = async () => ({ transactions: [], rejected: [] });
  await run("empty");
  assert.equal(saved[2]![5], null);
});

test("an unreadable movement is kept with the account, masked and read again, without stopping the checkpoint", async () => {
  const { dependencies, saved, readFilters } = harness();
  const odd = { id: "odd", bookedOn: "2026-12-04", description: "PIX CPF12345678901" }, kept = { ...odd, description: "PIX CPF[documento]" };
  const read = dependencies.client.listTransactions;
  dependencies.client.listTransactions = async (...args) => ({ ...await read(...args), rejected: [odd] });
  assert.equal((await runPluggySync(dependencies, settings, { requestId: "odd", scheduled: false }, { now: () => now })).status, "succeeded");
  assert.deepEqual([saved[0]![5], saved[0]![6]], [now, [kept]]);

  dependencies.repository.listAccountLinks = async () => [{ ...link, checkpointAt: now, unreadable: [kept] }];
  dependencies.client.listTransactions = read;
  await runPluggySync(dependencies, settings, { requestId: "read", scheduled: false }, { now: () => now });
  assert.deepEqual([readFilters.at(-1), saved[1]![6]], [{ ids: ["odd"] }, []], "sai da lista quando o banco corrige ou retira");
});
