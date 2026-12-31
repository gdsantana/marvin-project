import { pluggySnapshotSchema, type PluggySnapshot, type PluggySnapshotTransaction } from "@finance/contracts";
import { isSettledPluggyMovement, summarizePluggyOverview } from "@finance/domain";
import { todayCivil } from "@/components/finance-format";
import { pluggyClient, pluggyErrorStatus, type PluggyAccount, type PluggyClient, type PluggyCredentials, type PluggyItem } from "../client";
import type { PluggyTransaction } from "../client/normalize";

type Connection = { id: string; itemId: string; name: string };
type Range = { from: string; to: string };
type Client = Pick<PluggyClient, "getItem" | "listAccounts" | "listTransactions">;
type ConnectionViews = Pick<PluggySnapshot, "connections" | "accounts">;
type CollectedView = { lastCollectedAt: string; view: ConnectionViews; until: number };

const statusTtl = 60_000;
const viewTtl = 86_400_000;
const maxCachedViews = 24;

export function supportsPluggyRange({ from, to }: Range, now = new Date()) {
  const today = todayCivil(now);
  const [year, month] = today.slice(0, 7).split("-").map(Number);
  const previousMonth = new Date(Date.UTC(year!, month! - 2, 1)).toISOString().slice(0, 10);
  const nextMonthEnd = new Date(Date.UTC(year!, month! + 1, 0)).toISOString().slice(0, 10);
  return from >= previousMonth && from <= today && to <= nextMonthEnd
    && Date.parse(to) - Date.parse(from) <= 31 * 86_400_000;
}

function unavailable(connection: Connection, item?: PluggyItem, error?: unknown): ConnectionViews {
  return {
    connections: [{
      id: connection.id, name: connection.name, status: item?.status === "expired" ? "expired" : pluggyErrorStatus(error),
      lastCollectedAt: item?.lastCollectedAt ?? null,
    }],
    accounts: [],
  };
}

function dashboardMovement(transaction: PluggyTransaction, account: PluggyAccount, sandbox: boolean): PluggySnapshotTransaction {
  const { id, bookedOn, occurredOn, occurredAt, description, status, category } = transaction;
  let { kind, amountMinor } = transaction;
  const categoryId = transaction.categoryId ?? "";
  const root = /^\d{8}$/.test(categoryId) ? Number(categoryId.slice(0, 2)) : 0;
  if (kind === "unknown" && isSettledPluggyMovement({ status })) {
    const amount = BigInt(amountMinor);
    const spendingCategory = root >= 7 && root <= 21;
    if (account.type === "bank" && root === 1 && amount > 0n) kind = "income";
    if (root === 4 || root === 5) kind = "transfer";
    if (spendingCategory && account.type === "bank" && amount < 0n) kind = "expense";
    // Pluggy Bank can label synthetic card purchases as credits.
    if (spendingCategory && sandbox && account.type === "credit_card" && amount > 0n && category?.toLowerCase() !== "cashback") {
      kind = "credit_purchase";
      amountMinor = String(-amount);
    }
  }
  return { id, bookedOn, occurredOn, occurredAt, description, amountMinor, kind, status, category };
}

export function createPluggyDashboardReader(client: Client, now: () => Date = () => new Date()) {
  const status = new Map<string, { until: number; item: PluggyItem }>();
  const views = new Map<string, CollectedView>();
  const pending = new Map<string, Promise<ConnectionViews>>();

  async function getView(prefix: string, connection: Connection, credentials: PluggyCredentials, range: Range): Promise<ConnectionViews> {
    const time = now().getTime();
    const itemCacheKey = `${prefix}:${connection.id}`;
    const viewCacheKey = `${itemCacheKey}:${range.from}:${range.to}`;
    let item: PluggyItem;
    try {
      const cached = status.get(itemCacheKey);
      if (cached && cached.until > time) item = cached.item;
      else {
        item = await client.getItem(credentials, connection.itemId, AbortSignal.timeout(20_000));
        if (status.size >= maxCachedViews) status.delete(status.keys().next().value!);
        status.set(itemCacheKey, { until: time + statusTtl, item });
      }
    } catch (error) {
      views.delete(viewCacheKey);
      return unavailable(connection, undefined, error);
    }
    if (item.status === "expired" || item.status === "unavailable" || (item.consentExpiresAt && Date.parse(item.consentExpiresAt) <= time)) {
      views.delete(viewCacheKey);
      return unavailable(connection, { ...item, status: item.status === "unavailable" ? "unavailable" : "expired" });
    }
    const cached = views.get(viewCacheKey);
    if (cached && cached.until > time && cached.lastCollectedAt === item.lastCollectedAt && item.status === "active" && !item.partial) return cached.view;
    const connectionState = {
      id: connection.id, name: connection.name, status: item.status, lastCollectedAt: item.lastCollectedAt,
    };
    const signal = AbortSignal.timeout(25_000);
    let accounts;
    try {
      accounts = await client.listAccounts(credentials, connection.itemId, signal);
    } catch {
      return unavailable(connection, item);
    }
    const rows: PluggySnapshot["accounts"] = [];
    for (const account of accounts) {
      let transactions: PluggySnapshot["accounts"][number]["transactions"] = [];
      let coverage: PluggySnapshot["accounts"][number]["coverage"] = item.partial ? "partial" : "unknown";
      try {
        const read = await client.listTransactions(credentials, account, range, signal);
        if (read.rejected.length) coverage = "partial";
        transactions = read.transactions.flatMap(transaction => {
          const day = transaction.bookedOn ?? transaction.occurredOn;
          if (!day || day < range.from || day > range.to) return [];
          return [dashboardMovement(transaction, account, item.isSandbox === true)];
        });
      } catch {
        coverage = "unavailable";
      }
      rows.push({ ...account, balanceMinor: coverage === "unavailable" ? null : account.balanceMinor, connectionId: connection.id, coverage, transactions });
    }
    const view = { connections: [connectionState], accounts: rows };
    if (item.lastCollectedAt && item.status === "active" && !item.partial && rows.length && rows.every(account => account.coverage !== "unavailable")) {
      if (views.size >= maxCachedViews) views.delete(views.keys().next().value!);
      views.set(viewCacheKey, { lastCollectedAt: item.lastCollectedAt, view, until: time + viewTtl });
    }
    return view;
  }

  return async function read({ spaceId, userId }: { spaceId: string; userId: string }, revision: number, credentials: PluggyCredentials, connections: readonly Connection[], range: Range): Promise<PluggySnapshot> {
    const prefix = `${spaceId}:${userId}:${revision}`;
    const results = await Promise.all(connections.map(connection => {
      const key = `${prefix}:${connection.id}:${range.from}:${range.to}`;
      const existing = pending.get(key);
      if (existing) return existing;
      const view = getView(prefix, connection, credentials, range).finally(() => pending.delete(key));
      pending.set(key, view);
      return view;
    }));
    const accounts = results.flatMap(result => result.accounts);
    const currentConnections = results.flatMap(result => result.connections);
    const coverage = accounts.length === 0 || accounts.every(account => account.coverage === "unavailable")
      ? "unavailable"
      : currentConnections.some(connection => connection.status !== "active")
        || accounts.some(account => account.coverage === "partial" || account.coverage === "unavailable") ? "partial" : "unknown";
    const data = { ...range, connections: currentConnections, accounts };
    return pluggySnapshotSchema.parse({
      source: "pluggy", ...data, generatedAt: now().toISOString(), coverage,
      overview: coverage === "unavailable" ? undefined : summarizePluggyOverview(data),
    });
  };
}

export const readPluggyDashboard = createPluggyDashboardReader(pluggyClient);
