import type { SpaceAccess } from "@finance/db";
import { collectFor } from "../participants";

type Participant = Pick<SpaceAccess, "userId" | "spaceId">;

const maxAttempts = 3;
/** Notices are not signed, so whoever learns the address can repeat them. This limits what that costs. */
const gapMs = 5 * 60_000;
/** Longer than a collection may take. A query stuck in the database must not hold the next notices. */
const stuckMs = 3 * 60_000;

async function collect(participant: Participant) {
  const { status } = await collectFor(participant);
  return status === "succeeded" || status === "paused";
}

async function collectInTime(participant: Participant) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([collect(participant), new Promise<boolean>(resolve => { timer = setTimeout(resolve, stuckMs, false); })]);
  } catch {
    console.error("[pluggy-webhook] collection failed");
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One collection reads every bank of the person, so the first notice starts it at once and those that follow share the next, after the gap.
 * It is tried again a few times, since another collection may be holding a bank. After that the daily run recovers it.
 */
function createNoticeQueue(participant: Participant) {
  let running = false, wanted = false, failures = 0;
  return async () => {
    wanted = true;
    failures = 0;
    if (running) return;
    running = true;
    while (wanted) {
      wanted = false;
      if (!await collectInTime(participant) && ++failures < maxAttempts) wanted = true;
      await new Promise<void>(resolve => { setTimeout(resolve, gapMs).unref(); });
    }
    running = false;
  };
}

const runtime = globalThis as typeof globalThis & { marvinPluggyNotices?: Map<string, ReturnType<typeof createNoticeQueue>> };

export function requestPluggyCollection(participant: Participant) {
  const queues = runtime.marvinPluggyNotices ??= new Map<string, ReturnType<typeof createNoticeQueue>>();
  const key = `${participant.spaceId}:${participant.userId}`;
  const request = queues.get(key) ?? createNoticeQueue(participant);
  queues.set(key, request);
  void request();
}
