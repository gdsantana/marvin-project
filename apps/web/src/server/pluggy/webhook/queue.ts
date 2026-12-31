import { randomUUID } from "node:crypto";
import { serviceSpace } from "../../http";
import { credentialsFor, pluggyApplication } from "../application";
import { pluggyClient } from "../client";
import { runPluggySync } from "../sync";

const maxAttempts = 3;
/** Notices are not signed, so whoever learns the address can repeat them. This limits what that costs. */
const gapMs = 5 * 60_000;
/** Longer than a collection may take. A query stuck in the database must not hold the next notices. */
const stuckMs = 3 * 60_000;

/** A notice has no signed-in person, so it acts for the service space, like the scheduled run. Items of other spaces are ignored. */
export async function noticeContext() {
  const access = await serviceSpace();
  if (!access) return null;
  const application = pluggyApplication({ spaceId: access.spaceId, actor: { userId: access.userId } });
  return { ...application, settings: await application.repository.getSettings(access.userId) };
}

async function collect() {
  const context = await noticeContext();
  if (!context) return false;
  const { repository, service, settings } = context;
  const { status } = await runPluggySync({ repository, service, client: pluggyClient, credentials: () => credentialsFor(settings!) }, settings, { requestId: randomUUID(), scheduled: false });
  return status === "succeeded" || status === "paused";
}

async function collectInTime() {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([collect(), new Promise<boolean>(resolve => { timer = setTimeout(resolve, stuckMs, false); })]);
  } catch {
    console.error("[pluggy-webhook] collection failed");
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One collection reads every bank, so the first notice starts it at once and those that follow share the next, after the gap.
 * It is tried again a few times, since another collection may be holding a bank. After that the daily run recovers it.
 */
function createNoticeQueue() {
  let running = false, wanted = false, failures = 0;
  return async () => {
    wanted = true;
    failures = 0;
    if (running) return;
    running = true;
    while (wanted) {
      wanted = false;
      if (!await collectInTime() && ++failures < maxAttempts) wanted = true;
      await new Promise<void>(resolve => { setTimeout(resolve, gapMs).unref(); });
    }
    running = false;
  };
}

const runtime = globalThis as typeof globalThis & { marvinPluggyNotices?: ReturnType<typeof createNoticeQueue> };

export function requestPluggyCollection() {
  void (runtime.marvinPluggyNotices ??= createNoticeQueue())();
}
