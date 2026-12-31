type Listener = () => void;
const runtime = globalThis as typeof globalThis & {
  marvinSpaceListeners?: Map<string, Set<Listener>>;
  marvinSpaceRevisions?: { process: string; counts: Map<string, number> };
};
// shortcut: notifications are process-local; use shared pub/sub before running multiple Web instances.
const spaces = runtime.marvinSpaceListeners ??= new Map<string, Set<Listener>>();

const revisions = runtime.marvinSpaceRevisions ??= { process: crypto.randomUUID(), counts: new Map<string, number>() };

/** Changes with every notification of the space and every restart. A page compares it to know whether its data is still current. */
export const financeRevision = (spaceId: string) => `${revisions.process}:${revisions.counts.get(spaceId) ?? 0}`;

export function subscribeFinanceChanges(spaceId: string, listener: Listener) {
  const listeners = spaces.get(spaceId) ?? new Set<Listener>();
  spaces.set(spaceId, listeners.add(listener));
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && spaces.get(spaceId) === listeners) spaces.delete(spaceId);
  };
}

export function notifyFinanceChanges(spaceId: string) {
  revisions.counts.set(spaceId, (revisions.counts.get(spaceId) ?? 0) + 1);
  const listeners = spaces.get(spaceId);
  for (const listener of listeners ?? []) {
    try { listener(); } catch { listeners!.delete(listener); }
  }
}

const mutations = new Set([
  "createInvestmentAsset", "recordLot", "configureReserve", "recordInvestmentPosition", "reclassifyInvestmentPosition", "createInstitution", "correctOpeningBalance", "createAccount", "createCategory", "configureCard",
  "createIncome", "createExpense", "createTransfer", "createCreditPurchase", "createCashback", "createRefund",
  "createStatementAdjustment", "allocateOpeningDebt", "payStatement", "closeStatement", "createExpenseForecast", "cancelExpenseForecast",
  "realizeExpenseForecast", "correctTransaction", "reverseTransaction",
]);

export function withFinanceNotifications<T extends object>(service: T, spaceId: string): T {
  return new Proxy(service, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof property !== "string" || !mutations.has(property) || typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const result: unknown = await Reflect.apply(value, target, args);
        notifyFinanceChanges(spaceId);
        return result;
      };
    },
  });
}

export function createFinanceEventStream(signal: AbortSignal, spaceId: string, readAccess: () => Promise<unknown>) {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (message: string) => { if (!closed) controller.enqueue(encoder.encode(message)); };
      const unsubscribe = subscribeFinanceChanges(spaceId, () => send("event: finance-changed\ndata: {}\n\n"));
      const timer = setInterval(() => {
        void readAccess().then(access => {
          if (!access) cleanup();
          else send(": heartbeat\n\n");
        }).catch(cleanup);
      }, 20_000);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        unsubscribe();
        signal.removeEventListener("abort", cleanup);
        controller.close();
      };
      signal.addEventListener("abort", cleanup, { once: true });
      if (signal.aborted) cleanup();
      else send(`: connected\n\nevent: revision\ndata: ${financeRevision(spaceId)}\n\n`);
    },
    cancel() { cleanup(); },
  });
}
