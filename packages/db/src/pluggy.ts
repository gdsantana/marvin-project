import { randomUUID } from "node:crypto";
import { and, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Database } from "./client.js";
import { createFinanceTransactionContext, serializableFinanceTransaction } from "./repositories.js";
import { runInFinanceSpace, type FinanceScope } from "./scope.js";
import { accounts, pluggyAccountLinks, pluggyConnections, pluggyObservations, pluggyReviewPreviews, pluggyRuns, pluggySettings } from "./schema/index.js";

type SettingsInput = Pick<typeof pluggySettings.$inferInsert, "clientId" | "encryptedSecret" | "reconciliationEnabled" | "fromOn">;
type ConnectionInput = Pick<typeof pluggyConnections.$inferInsert, "itemId" | "name">;
type LinkInput = Pick<typeof pluggyAccountLinks.$inferInsert, "connectionId" | "externalAccountId" | "accountId">;
type LinkChange = Omit<LinkInput, "accountId"> & { accountId: string | null };
type ObservationInput = Omit<typeof pluggyObservations.$inferInsert, "id" | "userId" | "connectionId" | "externalAccountId" | "accountId" | "version" | "linkedTransactionId" | "proposalContext">;
type Run = typeof pluggyRuns.$inferSelect;
type RunResult = Pick<Run, "retrieved" | "pending"> & { status: Exclude<Run["status"], "in_progress"> };
type PreviewInput = Pick<typeof pluggyReviewPreviews.$inferInsert, "observationId" | "observationVersion" | "action" | "payload" | "payloadHash">;

const nextRevision = sql`${pluggySettings.revision} + 1`;
const nextVersion = sql`${pluggyObservations.version} + 1`;
const leaseDeadline = sql`now() + interval '5 minutes'`;
const settingsRevision = (userId: string, revision: number) => and(eq(pluggySettings.userId, userId), eq(pluggySettings.revision, revision));
const connectionScope = (userId: string, connectionId: string) => and(eq(pluggyConnections.userId, userId), eq(pluggyConnections.id, connectionId));
const observationScope = (userId: string, id: string) => and(eq(pluggyObservations.userId, userId), eq(pluggyObservations.id, id));
const previewScope = (userId: string, id: string) => and(eq(pluggyReviewPreviews.userId, userId), eq(pluggyReviewPreviews.id, id));

async function lockSettings(db: Database, userId: string) {
  const [settings] = await db.select().from(pluggySettings).where(eq(pluggySettings.userId, userId)).for("update");
  return settings ?? null;
}

function hasCurrentLink(db: Database) {
  return exists(db.select({ id: pluggyAccountLinks.id }).from(pluggyAccountLinks).where(and(
    eq(pluggyAccountLinks.userId, pluggyObservations.userId), eq(pluggyAccountLinks.connectionId, pluggyObservations.connectionId),
    eq(pluggyAccountLinks.externalAccountId, pluggyObservations.externalAccountId), eq(pluggyAccountLinks.accountId, pluggyObservations.accountId),
  )));
}

async function listAccountLinks(db: Database, userId: string) {
  return db.select().from(pluggyAccountLinks).where(eq(pluggyAccountLinks.userId, userId));
}

function createPluggyContext(db: Database) {
  return {
    async getSettings(userId: string) {
      const [row] = await db.select().from(pluggySettings).where(eq(pluggySettings.userId, userId));
      return row ?? null;
    },

    async saveSettings(userId: string, expectedRevision: number | null, input: SettingsInput) {
      if (expectedRevision === null) {
        const [row] = await db.insert(pluggySettings).values({ userId, ...input }).onConflictDoNothing().returning();
        return row ?? null;
      }
      return db.transaction(async tx => {
        const previous = await lockSettings(tx, userId);
        if (previous?.revision !== expectedRevision) return null;
        const [row] = await tx.update(pluggySettings).set({ ...input, revision: nextRevision })
          .where(settingsRevision(userId, expectedRevision)).returning();
        if (previous.fromOn !== row!.fromOn || previous.clientId !== row!.clientId) {
          await tx.update(pluggyAccountLinks).set({ checkpointAt: null }).where(eq(pluggyAccountLinks.userId, userId));
        }
        await tx.update(pluggyConnections).set({ leaseToken: null, leaseExpiresAt: null }).where(eq(pluggyConnections.userId, userId));
        return row!;
      });
    },

    async listConnections(userId: string) {
      return db.select({ id: pluggyConnections.id, itemId: pluggyConnections.itemId, name: pluggyConnections.name })
        .from(pluggyConnections).where(eq(pluggyConnections.userId, userId));
    },

    async addConnection(userId: string, revision: number, input: ConnectionInput) {
      return db.transaction(async tx => {
        if ((await lockSettings(tx, userId))?.revision !== revision) return null;
        const [row] = await tx.insert(pluggyConnections).values({ userId, ...input }).onConflictDoNothing().returning();
        if (!row) return null;
        await tx.update(pluggySettings).set({ revision: nextRevision }).where(settingsRevision(userId, revision));
        return row;
      });
    },

    listAccountLinks(userId: string) {
      return listAccountLinks(db, userId);
    },

    async saveAccountLinks(userId: string, revision: number, input: readonly LinkChange[]) {
      return db.transaction(async tx => {
        if ((await lockSettings(tx, userId))?.revision !== revision) return false;
        const key = (link: Pick<LinkInput, "connectionId" | "externalAccountId">) => `${link.connectionId}/${link.externalAccountId}`;
        const current = await listAccountLinks(tx, userId);
        const byKey = new Map(current.map(link => [key(link), link]));
        const changes = input.filter(link => (byKey.get(key(link))?.accountId ?? null) !== link.accountId);
        if (changes.length === 0) return true;

        const changedKeys = new Set(changes.map(key));
        const replaced = current.filter(link => changedKeys.has(key(link)));
        const inserts = changes.flatMap(link => link.accountId === null ? [] : [{ ...link, userId, accountId: link.accountId }]);
        const finalAccountIds = [
          ...current.filter(link => !changedKeys.has(key(link))).map(link => link.accountId),
          ...inserts.map(link => link.accountId),
        ];
        if (new Set(finalAccountIds).size !== finalAccountIds.length) return false;
        if (inserts.length > 0) {
          // Participants lock only their own settings, so the shared account is what serializes them.
          await tx.select({ id: accounts.id }).from(accounts)
            .where(inArray(accounts.id, inserts.map(link => link.accountId))).orderBy(accounts.id).for("update");
          const followedByOthers = await tx.select({ id: pluggyAccountLinks.id }).from(pluggyAccountLinks).where(and(
            ne(pluggyAccountLinks.userId, userId), inArray(pluggyAccountLinks.accountId, inserts.map(link => link.accountId)),
          )).limit(1);
          if (followedByOthers.length > 0) return false;
        }

        // Remove all replaced links first so accounts can be swapped under the unique constraint.
        if (replaced.length > 0) {
          await tx.delete(pluggyAccountLinks).where(inArray(pluggyAccountLinks.id, replaced.map(link => link.id)));
        }
        if (inserts.length > 0) await tx.insert(pluggyAccountLinks).values(inserts);
        await tx.update(pluggySettings).set({ revision: nextRevision }).where(settingsRevision(userId, revision));
        await tx.update(pluggyConnections).set({ leaseToken: null, leaseExpiresAt: null }).where(and(
          eq(pluggyConnections.userId, userId), inArray(pluggyConnections.id, [...new Set(changes.map(link => link.connectionId))]),
        ));
        return true;
      });
    },

    async lastRun(userId: string) {
      const [row] = await db.select({
        status: pluggyRuns.status, finishedAt: pluggyRuns.finishedAt, retrieved: pluggyRuns.retrieved, pending: pluggyRuns.pending,
      }).from(pluggyRuns).where(and(eq(pluggyRuns.userId, userId), ne(pluggyRuns.status, "in_progress")))
        .orderBy(desc(pluggyRuns.finishedAt)).limit(1);
      return row ?? null;
    },

    async startRun(userId: string, revision: number, requestId: string, scheduledOn: string | null) {
      return db.transaction(async tx => {
        const settings = await lockSettings(tx, userId);
        if (!settings?.reconciliationEnabled || settings.revision !== revision) return { status: "paused" as const };
        const leaseToken = randomUUID();
        const [inserted] = await tx.insert(pluggyRuns).values({
          userId, revision, requestId, scheduledOn, leaseToken, leaseExpiresAt: leaseDeadline,
        }).onConflictDoNothing().returning();
        if (inserted) return { status: "claimed" as const, run: inserted };
        const scope = and(eq(pluggyRuns.userId, userId), or(eq(pluggyRuns.requestId, requestId),
          scheduledOn ? eq(pluggyRuns.scheduledOn, scheduledOn) : undefined));
        const [run] = await tx.select().from(pluggyRuns).where(scope).limit(1);
        if (!run) throw new Error("Não foi possível recuperar a rodada Pluggy.");
        if (run.status === "succeeded" && run.revision === revision) return { status: "existing" as const, run };
        const [claimed] = await tx.update(pluggyRuns).set({
          revision, status: "in_progress", leaseToken, leaseExpiresAt: leaseDeadline, finishedAt: null, retrieved: 0, pending: 0,
        }).where(and(eq(pluggyRuns.userId, userId), eq(pluggyRuns.requestId, run.requestId),
          or(ne(pluggyRuns.status, "in_progress"), ne(pluggyRuns.revision, revision), lte(pluggyRuns.leaseExpiresAt, sql`now()`)))).returning();
        return claimed ? { status: "claimed" as const, run: claimed } : { status: "existing" as const, run };
      });
    },

    async finishRun(userId: string, requestId: string, leaseToken: string, result: RunResult) {
      const [row] = await db.update(pluggyRuns).set({ ...result, finishedAt: sql`now()` })
        .where(and(eq(pluggyRuns.userId, userId), eq(pluggyRuns.requestId, requestId), eq(pluggyRuns.leaseToken, leaseToken),
          eq(pluggyRuns.status, "in_progress"))).returning();
      return row ?? null;
    },

    async claimConnection(userId: string, connectionId: string, revision: number) {
      return db.transaction(async tx => {
        const settings = await lockSettings(tx, userId);
        if (!settings?.reconciliationEnabled || settings.revision !== revision) return null;
        const leaseToken = randomUUID();
        const [row] = await tx.update(pluggyConnections).set({ leaseToken, leaseExpiresAt: leaseDeadline })
          .where(and(connectionScope(userId, connectionId),
            or(isNull(pluggyConnections.leaseExpiresAt), lte(pluggyConnections.leaseExpiresAt, sql`now()`))))
          .returning({ leaseToken: pluggyConnections.leaseToken });
        return row?.leaseToken ?? null;
      });
    },

    async releaseConnection(userId: string, connectionId: string, leaseToken: string) {
      await db.update(pluggyConnections).set({ leaseToken: null, leaseExpiresAt: null })
        .where(and(connectionScope(userId, connectionId), eq(pluggyConnections.leaseToken, leaseToken)));
    },

    async saveAccountSync(userId: string, revision: number, leaseToken: string, link: LinkInput, observations: ObservationInput[], checkpointAt: Date) {
      return db.transaction(async tx => {
        const settings = await lockSettings(tx, userId);
        if (!settings?.reconciliationEnabled || settings.revision !== revision) return false;
        const [lease] = await tx.select({ id: pluggyConnections.id }).from(pluggyConnections).where(and(
          connectionScope(userId, link.connectionId), eq(pluggyConnections.leaseToken, leaseToken),
          gt(pluggyConnections.leaseExpiresAt, sql`now()`),
        )).for("update");
        if (!lease) return false;
        const [updated] = await tx.update(pluggyAccountLinks).set({
          checkpointAt: sql`greatest(${pluggyAccountLinks.checkpointAt}, ${checkpointAt.toISOString()}::timestamptz)`,
        }).where(and(eq(pluggyAccountLinks.userId, userId), eq(pluggyAccountLinks.connectionId, link.connectionId),
          eq(pluggyAccountLinks.externalAccountId, link.externalAccountId), eq(pluggyAccountLinks.accountId, link.accountId)))
          .returning({ id: pluggyAccountLinks.id });
        if (!updated) return false;
        for (const observation of observations) {
          await tx.insert(pluggyObservations).values({ userId, ...link, ...observation }).onConflictDoUpdate({
            target: [pluggyObservations.connectionId, pluggyObservations.externalAccountId, pluggyObservations.externalTransactionId],
            set: { ...observation, accountId: link.accountId, proposalContext: null, version: nextVersion },
            setWhere: or(
              ne(pluggyObservations.fingerprint, observation.fingerprint),
              ne(pluggyObservations.accountId, link.accountId),
              and(ne(pluggyObservations.state, "resolved"), or(
                ne(pluggyObservations.state, observation.state),
                ne(pluggyObservations.candidates, sql`${JSON.stringify(observation.candidates)}::jsonb`),
              )),
            ),
          });
        }
        return true;
      });
    },

    async listObservations(userId: string, limit = 100) {
      return db.select().from(pluggyObservations).where(and(eq(pluggyObservations.userId, userId),
        ne(pluggyObservations.state, "resolved"), hasCurrentLink(db)))
        .orderBy(desc(pluggyObservations.observedAt), desc(pluggyObservations.id)).limit(Math.max(1, Math.min(limit, 500)));
    },

    async listAccountObservationsForSync(userId: string, connectionId: string, externalAccountId: string, limit = 500) {
      return db.select().from(pluggyObservations).where(and(
        eq(pluggyObservations.userId, userId), eq(pluggyObservations.connectionId, connectionId),
        eq(pluggyObservations.externalAccountId, externalAccountId), hasCurrentLink(db),
        or(ne(pluggyObservations.state, "resolved"), gte(pluggyObservations.observedAt, sql`now() - interval '90 days'`)),
      )).orderBy(sql`${pluggyObservations.state} = 'resolved'`, desc(pluggyObservations.observedAt), desc(pluggyObservations.id))
        .limit(Math.max(1, Math.min(limit, 500)));
    },

    async countPendingObservations(userId: string) {
      const [row] = await db.select({ count: count() }).from(pluggyObservations).where(and(
        eq(pluggyObservations.userId, userId), ne(pluggyObservations.state, "resolved"), hasCurrentLink(db),
      ));
      return row?.count ?? 0;
    },

    async getObservation(userId: string, observationId: string) {
      const [observation] = await db.select().from(pluggyObservations).where(observationScope(userId, observationId));
      return observation ?? null;
    },

    async saveProposal(userId: string, observationId: string, observationVersion: number, context: string) {
      return db.transaction(async tx => {
        if (!(await lockSettings(tx, userId))?.reconciliationEnabled) return null;
        const [row] = await tx.update(pluggyObservations).set({ proposalContext: context, version: nextVersion }).where(and(
          observationScope(userId, observationId), eq(pluggyObservations.version, observationVersion),
          ne(pluggyObservations.state, "resolved"), hasCurrentLink(tx),
        )).returning();
        return row ?? null;
      });
    },

    async createPreview(userId: string, input: PreviewInput) {
      return db.transaction(async tx => {
        const settings = await lockSettings(tx, userId);
        if (!settings?.reconciliationEnabled) return null;
        const [observation] = await tx.select({ id: pluggyObservations.id }).from(pluggyObservations).where(and(
          observationScope(userId, input.observationId), eq(pluggyObservations.version, input.observationVersion),
          ne(pluggyObservations.state, "resolved"), hasCurrentLink(tx),
        )).for("update");
        if (!observation) return null;
        const [preview] = await tx.insert(pluggyReviewPreviews).values({
          ...input, userId, revision: settings.revision, expiresAt: sql`now() + interval '7 days'`,
        }).returning();
        return preview!;
      });
    },

    async getPreview(userId: string, previewId: string) {
      const [preview] = await db.select().from(pluggyReviewPreviews).where(previewScope(userId, previewId));
      return preview ?? null;
    },
  };
}

type PluggyContext = ReturnType<typeof createPluggyContext>;

/** Runs every operation of the context inside its own transaction, bound to the space. */
function scopedPluggyContext(db: Database, scope: FinanceScope): PluggyContext {
  const names = Object.keys(createPluggyContext(db)) as (keyof PluggyContext)[];
  return Object.fromEntries(names.map(name => [name, (...args: unknown[]) => runInFinanceSpace(db, scope, async tx => {
    const operation = createPluggyContext(tx)[name] as (...args: unknown[]) => Promise<unknown>;
    return operation(...args);
  })])) as unknown as PluggyContext;
}

export function createPluggyRepository(db: Database, scope: FinanceScope) {
  return {
    ...scopedPluggyContext(db, scope),
    async commitPreview<T>(
      userId: string,
      previewId: string,
      apply: (preview: typeof pluggyReviewPreviews.$inferSelect, observation: typeof pluggyObservations.$inferSelect,
        finance: ReturnType<typeof createFinanceTransactionContext>) => Promise<{ value: T; transactionId?: string }>,
    ) {
      return serializableFinanceTransaction(db, scope, async tx => {
        const settings = await lockSettings(tx, userId);
        const [preview] = await tx.select().from(pluggyReviewPreviews).where(and(
          previewScope(userId, previewId), or(gt(pluggyReviewPreviews.expiresAt, sql`now()`), isNotNull(pluggyReviewPreviews.consumedAt)),
        )).for("update");
        if (!preview) return { status: "stale" as const };
        if (preview.consumedAt) return { status: "replayed" as const, transactionId: preview.transactionId };
        if (!settings?.reconciliationEnabled || settings.revision !== preview.revision) return { status: "stale" as const };
        const [observation] = await tx.select().from(pluggyObservations).where(and(
          observationScope(userId, preview.observationId), eq(pluggyObservations.version, preview.observationVersion), ne(pluggyObservations.state, "resolved"),
        )).for("update");
        if (!observation) return { status: "stale" as const };
        const [link] = await tx.select({ id: pluggyAccountLinks.id }).from(pluggyAccountLinks).where(and(
          eq(pluggyAccountLinks.userId, userId), eq(pluggyAccountLinks.connectionId, observation.connectionId),
          eq(pluggyAccountLinks.externalAccountId, observation.externalAccountId), eq(pluggyAccountLinks.accountId, observation.accountId),
        ));
        if (!link) return { status: "stale" as const };
        await tx.update(pluggySettings).set({ reconciliationEnabled: settings.reconciliationEnabled })
          .where(settingsRevision(userId, settings.revision));
        const result = await apply(preview, observation, createFinanceTransactionContext(tx));
        const transactionId = result.transactionId ?? null;
        await tx.update(pluggyReviewPreviews).set({ consumedAt: sql`now()`, transactionId }).where(previewScope(userId, previewId));
        await tx.update(pluggyObservations).set({
          version: nextVersion,
          ...(preview.action !== "defer" ? { state: "resolved", linkedTransactionId: transactionId ?? observation.linkedTransactionId } : {}),
        }).where(observationScope(userId, preview.observationId));
        return { status: "applied" as const, value: result.value, transactionId };
      });
    },
  };
}
