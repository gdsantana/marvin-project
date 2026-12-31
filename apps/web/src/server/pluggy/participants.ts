import type { SpaceAccess } from "@finance/db";
import { randomUUID } from "node:crypto";
import { domainErrorOf } from "../../lib/api-errors";
import { spaceApplication } from "../finance";
import { credentialsFor, pluggyApplication } from "./application";
import { pluggyClient } from "./client";
import { runPluggySync } from "./sync";

type Participant = Pick<SpaceAccess, "userId" | "spaceId">;
type Trigger = { requestId: string; scheduled: boolean };

/** Reads the banks one person connected in one space, with that person's own credential and access. */
export async function collectFor({ userId, spaceId }: Participant, trigger: Trigger = { requestId: randomUUID(), scheduled: false }, signal?: AbortSignal) {
  const { repository, service } = pluggyApplication({ spaceId, actor: { userId } });
  const settings = await repository.getSettings(userId);
  return runPluggySync({ repository, service, client: pluggyClient, credentials: () => credentialsFor(settings!) }, settings, trigger, { signal });
}

/** Who reads this bank connection. The same bank may be connected by more than one person, or in more than one space. */
export async function connectionReaders(itemId: string, clientId?: string): Promise<Participant[]> {
  const readers: Participant[] = [];
  for (const { userId, spaceId } of await spaceApplication().writers()) {
    try {
      const { repository } = pluggyApplication({ spaceId, actor: { userId } });
      const settings = await repository.getSettings(userId);
      if (!settings?.reconciliationEnabled || clientId && clientId !== settings.clientId) continue;
      if ((await repository.listConnections(userId)).some(connection => connection.itemId === itemId)) readers.push({ userId, spaceId });
    } catch (error) {
      // Access that ended after the list was read is not an outage.
      if (domainErrorOf(error)?.code !== "SPACE_FORBIDDEN") throw error;
    }
  }
  return readers;
}

/** The daily run of everyone besides the service participation, one at a time. One failure does not stop the others. */
export async function collectOthers(service: Participant | null, trigger: Trigger) {
  for (const participant of await spaceApplication().writers()) {
    if (service && participant.userId === service.userId && participant.spaceId === service.spaceId) continue;
    try { await collectFor(participant, trigger); }
    catch { console.error("[pluggy-sync] collection failed for a participant"); }
  }
}
