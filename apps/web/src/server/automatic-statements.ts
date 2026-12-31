import { notifyFinanceChanges } from "./finance-events";

type CloseResult = { closedCount: number; checkedAt: string };
type StatementCloser = { closeDueAutomaticStatements(nowIso: string): Promise<CloseResult> };
type SpaceCloser = { spaceId: string; service: StatementCloser };
type LogEntry = { status: "succeeded" | "failed"; closedCount?: number };
type TimerHandle = { unref?: () => void };

export const AUTOMATIC_STATEMENT_CLOSING_INTERVAL_MS = 60_000;

export function createAutomaticStatementClosingRunner(
  loadSpaces: () => Promise<SpaceCloser[]>,
  now: () => Date = () => new Date(),
  log: (entry: LogEntry) => void = entry => {
    if (entry.status === "succeeded") console.info("[automatic-statement-closing] run", { status: entry.status, closedCount: entry.closedCount });
    else console.error("[automatic-statement-closing] run", { status: entry.status });
  },
) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      let closedCount = 0;
      let failed = false;
      for (const { spaceId, service } of await loadSpaces()) {
        try {
          const result = await service.closeDueAutomaticStatements(now().toISOString());
          closedCount += result.closedCount;
          if (result.closedCount > 0) notifyFinanceChanges(spaceId);
        } catch { failed = true; } // One space must not hold back the others.
      }
      log(failed ? { status: "failed" } : { status: "succeeded", closedCount });
    } catch {
      // Keep raw database errors and financial context out of process logs.
      log({ status: "failed" });
    } finally {
      running = false;
    }
  };
}

export function startAutomaticStatementClosing(options: {
  loadSpaces?: () => Promise<SpaceCloser[]>;
  now?: () => Date;
  log?: (entry: LogEntry) => void;
  setIntervalFn?: (callback: () => void, intervalMs: number) => TimerHandle;
} = {}) {
  const loadSpaces = options.loadSpaces ?? (async () => {
    const { financeApplication, spaceApplication } = await import("./finance");
    return (await spaceApplication().allIds()).map(spaceId => ({ spaceId, service: financeApplication({ spaceId, actor: "system" }).service }));
  });
  const run = createAutomaticStatementClosingRunner(loadSpaces, options.now, options.log);
  const timer = (options.setIntervalFn ?? setInterval)(() => { void run(); }, AUTOMATIC_STATEMENT_CLOSING_INTERVAL_MS);
  timer.unref?.();
  void run();
  return timer;
}
