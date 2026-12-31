import { randomUUID } from "node:crypto";
import { and, count, desc, eq, exists, gt, inArray, isNotNull, isNull, lte, max, ne, not, or, sql } from "drizzle-orm";
import type { Database } from "./client.js";
import { createFinanceTransactionContext, serializableFinanceTransaction } from "./repositories.js";
import { runInFinanceSpace, type FinanceScope } from "./scope.js";
import { accounts, pluggyAccountLinks, pluggyConnections, pluggyObservations, pluggyReviewPreviews, pluggyRuns, pluggySettings } from "./schema/index.js";

type SettingsInput = Pick<typeof pluggySettings.$inferInsert, "clientId" | "encryptedSecret" | "reconciliationEnabled" | "fromOn">;
type ConnectionInput = Pick<typeof pluggyConnections.$inferInsert, "itemId" | "name">;
type LinkInput = Pick<typeof pluggyAccountLinks.$inferInsert, "connectionId" | "externalAccountId" | "accountId">;
type LinkChange = Omit<LinkInput, "accountId"> & { accountId: string | null };
type ObservationInput = Omit<typeof pluggyObservations.$inferInsert, "id" | "userId" | "connectionId" | "externalAccountId" | "accountId" | "version" | "proposalContext" | "deferredUntil">;
type ObservationChange = { stored: { id: string; version: number } | null; values: ObservationInput };
type Run = typeof pluggyRuns.$inferSelect;
type RunResult = Pick<Run, "retrieved" | "pending"> & { status: Exclude<Run["status"], "in_progress"> };
type PreviewInput = Pick<typeof pluggyReviewPreviews.$inferInsert, "observationId" | "observationVersion" | "action" | "payload" | "payloadHash">;

const insertBatch = 500;
const nextRevision = sql`${pluggySettings.revision} + 1`;
const nextVersion = sql`${pluggyObservations.version} + 1`;
const leaseDeadline = sql`now() + interval '5 minutes'`;
const settingsRevision = (userId: string, revision: number) => and(eq(pluggySettings.userId, userId), eq(pluggySettings.revision, revision));
const connectionScope = (userId: string, connectionId: string) => and(eq(pluggyConnections.userId, userId), eq(pluggyConnections.id, connectionId));
const observationScope = (userId: string, id: string) => and(eq(pluggyObservations.userId, userId), eq(pluggyObservations.id, id));
const visibleConnection = (userId: string) => and(eq(pluggyConnections.userId, userId), isNull(pluggyConnections.removedAt));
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

/** Movements from the chosen start date on that were not postponed. One the bank withdrew only needs a decision when an entry depends on it and it did not come back in three days. */
function awaitingReview(db: Database, userId: string) {
  return and(eq(pluggyObservations.userId, userId), ne(pluggyObservations.state, "resolved"), hasCurrentLink(db),
    exists(db.select({ id: pluggySettings.userId }).from(pluggySettings).where(and(eq(pluggySettings.userId, pluggyObservations.userId),
      sql`coalesce(${pluggyObservations.bookedOn}, ${pluggyObservations.occurredOn}) >= ${pluggySettings.fromOn}`))),
    or(isNull(pluggyObservations.deferredUntil), lte(pluggyObservations.deferredUntil, sql`now()`)),
    or(isNull(pluggyObservations.removedAt), and(isNotNull(pluggyObservations.linkedTransactionId),
      sql`${pluggyObservations.observedAt} >= ${pluggyObservations.removedAt} + interval '3 days'`)));
}

/** Entries the review compensated because they did not match the bank, with their refunds. Neither answers a bank movement. */
async function listRefundedTransactionIds(db: Database, userId: string) {
  const rows = await db.select({ id: sql<string | null>`${pluggyReviewPreviews.payload} #>> '{input,decision,transactionId}'`, refundId: pluggyReviewPreviews.transactionId }).from(pluggyReviewPreviews)
    .where(and(eq(pluggyReviewPreviews.userId, userId), eq(pluggyReviewPreviews.action, "refund"), isNotNull(pluggyReviewPreviews.transactionId)));
  return rows.flatMap(row => [row.id, row.refundId].filter(id => id !== null));
}

/** Entries already tied to another movement that the bank still reports through the current connection of the account, or of any account when it is null. */
async function listLinkedTransactionIds(db: Database, userId: string, accountId: string | null, exceptObservationId?: string) {
  const rows = await db.select({ id: pluggyObservations.linkedTransactionId }).from(pluggyObservations).where(and(
    eq(pluggyObservations.userId, userId), accountId === null ? undefined : eq(pluggyObservations.accountId, accountId),
    exceptObservationId ? ne(pluggyObservations.id, exceptObservationId) : undefined, isNotNull(pluggyObservations.linkedTransactionId), isNull(pluggyObservations.removedAt), hasCurrentLink(db),
  ));
  return new Set([...rows.flatMap(row => row.id ?? []), ...await listRefundedTransactionIds(db, userId)]);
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
        // Accounts of the old application have other IDs in the new one. Without links its movements also leave the queue.
        if (previous.clientId !== row!.clientId) await tx.delete(pluggyAccountLinks).where(eq(pluggyAccountLinks.userId, userId));
        await tx.update(pluggyConnections).set({ leaseToken: null, leaseExpiresAt: null }).where(eq(pluggyConnections.userId, userId));
        return row!;
      });
    },

    async listConnections(userId: string) {
      return db.select({ id: pluggyConnections.id, itemId: pluggyConnections.itemId, name: pluggyConnections.name })
        .from(pluggyConnections).where(visibleConnection(userId));
    },

    async addConnection(userId: string, revision: number, input: ConnectionInput) {
      return db.transaction(async tx => {
        if ((await lockSettings(tx, userId))?.revision !== revision) return null;
        // The settings lock serializes this. The unique key includes `space_id`, which Drizzle does not know as a conflict target.
        const [restored] = await tx.update(pluggyConnections).set({ name: input.name, removedAt: null })
          .where(and(eq(pluggyConnections.userId, userId), eq(pluggyConnections.itemId, input.itemId), isNotNull(pluggyConnections.removedAt))).returning();
        const [row] = restored ? [restored] : await tx.insert(pluggyConnections).values({ userId, ...input }).onConflictDoNothing().returning();
        if (!row) return null;
        await tx.update(pluggySettings).set({ revision: nextRevision }).where(settingsRevision(userId, revision));
        return row;
      });
    },

    /**
     * Points a connection to another Item, or removes it when `itemId` is null. The account links are dropped because the new Item has
     * other account IDs. Movements and decisions stay, and the next run recognizes them through the local account.
     */
    async changeConnection(userId: string, revision: number, connectionId: string, itemId: string | null) {
      return db.transaction(async tx => {
        if ((await lockSettings(tx, userId))?.revision !== revision) return false;
        if (itemId !== null) {
          const [taken] = await tx.select({ id: pluggyConnections.id }).from(pluggyConnections)
            .where(and(eq(pluggyConnections.userId, userId), eq(pluggyConnections.itemId, itemId)));
          if (taken) return false;
        }
        const [row] = await tx.update(pluggyConnections).set({
          leaseToken: null, leaseExpiresAt: null, ...(itemId === null ? { removedAt: sql`now()` } : { itemId }),
        }).where(and(connectionScope(userId, connectionId), isNull(pluggyConnections.removedAt))).returning({ id: pluggyConnections.id });
        if (!row) return false;
        await tx.delete(pluggyAccountLinks).where(and(eq(pluggyAccountLinks.userId, userId), eq(pluggyAccountLinks.connectionId, connectionId)));
        await tx.update(pluggySettings).set({ revision: nextRevision }).where(settingsRevision(userId, revision));
        return true;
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

    /** What the main screen asks for whenever it opens, in one query. */
    async getStatus(userId: string) {
      const { clientId, reconciliationEnabled, fromOn } = pluggySettings;
      const [row] = await db.select({ clientId, reconciliationEnabled, fromOn, lastRunAt: max(pluggyRuns.finishedAt) }).from(pluggySettings)
        .leftJoin(pluggyRuns, and(eq(pluggyRuns.userId, pluggySettings.userId), ne(pluggyRuns.status, "in_progress")))
        .where(eq(pluggySettings.userId, userId)).groupBy(clientId, reconciliationEnabled, fromOn);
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

    /**
     * Writes what changed in one account together with its checkpoint. `checkpointAt` is null when the collection was not complete.
     * Existing rows are only written at the version that was read. If one changed meanwhile, nothing is saved and the next run reads again.
     */
    async saveAccountSync(userId: string, revision: number, leaseToken: string, link: LinkInput, changes: readonly ObservationChange[], checkpointAt: Date | null,
      unreadable: typeof pluggyAccountLinks.$inferSelect["unreadable"] = []) {
      const { connectionId, externalAccountId, accountId } = link;
      return db.transaction(async tx => {
        const settings = await lockSettings(tx, userId);
        if (!settings?.reconciliationEnabled || settings.revision !== revision) return false;
        const [lease] = await tx.select({ id: pluggyConnections.id }).from(pluggyConnections).where(and(
          connectionScope(userId, connectionId), eq(pluggyConnections.leaseToken, leaseToken),
          gt(pluggyConnections.leaseExpiresAt, sql`now()`),
        )).for("update");
        if (!lease) return false;
        const [updated] = await tx.update(pluggyAccountLinks).set({
          checkpointAt: sql`greatest(${pluggyAccountLinks.checkpointAt}, ${checkpointAt?.toISOString() ?? null}::timestamptz)`, unreadable,
        }).where(and(eq(pluggyAccountLinks.userId, userId), eq(pluggyAccountLinks.connectionId, connectionId),
          eq(pluggyAccountLinks.externalAccountId, externalAccountId), eq(pluggyAccountLinks.accountId, accountId)))
          .returning({ id: pluggyAccountLinks.id });
        if (!updated) return false;
        const added = changes.flatMap(({ stored, values }) => stored ? [] : [{ ...values, userId, connectionId, externalAccountId, accountId }]);
        for (let start = 0; start < added.length; start += insertBatch) {
          await tx.insert(pluggyObservations).values(added.slice(start, start + insertBatch));
        }
        for (const { stored, values } of changes) {
          if (!stored) continue;
          const [written] = await tx.update(pluggyObservations).set({ ...values, connectionId, externalAccountId, accountId, version: nextVersion,
            // What the user explained or postponed stays valid while the amount is the same. A withdrawal is a new question.
            deferredUntil: values.removedAt ? null : sql`CASE WHEN ${eq(pluggyObservations.amountMinor, values.amountMinor)} THEN ${pluggyObservations.deferredUntil} END`,
            proposalContext: sql`CASE WHEN ${eq(pluggyObservations.amountMinor, values.amountMinor)} THEN ${pluggyObservations.proposalContext} END` })
            .where(and(observationScope(userId, stored.id), eq(pluggyObservations.version, stored.version))).returning({ id: pluggyObservations.id });
          if (!written) throw new Error("A movimentação mudou durante a coleta.");
        }
        return true;
      });
    },

    /** Movements that can be decided now come first. `withoutContext` leaves out those the user already explained. */
    async listObservations(userId: string, { limit = 500, withoutContext = false } = {}) {
      const rows = await db.select().from(pluggyObservations).where(and(awaitingReview(db, userId), withoutContext ? isNull(pluggyObservations.proposalContext) : undefined))
        .orderBy(sql`${pluggyObservations.status} IN ('posted', 'open_bill') DESC`,
          sql`coalesce(${pluggyObservations.occurredOn}, ${pluggyObservations.bookedOn}) DESC NULLS LAST`, desc(pluggyObservations.id)).limit(limit);
      // An entry taken by another movement since the last run is no longer a candidate.
      const taken = new Map(await Promise.all([...new Set(rows.map(row => row.accountId))]
        .map(async accountId => [accountId, await listLinkedTransactionIds(db, userId, accountId)] as const)));
      return rows.map(row => ({ ...row, candidates: row.candidates.filter(candidate => !taken.get(row.accountId)!.has(candidate.transactionId)) }));
    },

    /** Every stored movement of a local account, under any connection, plus the ones already read from this external account. */
    async listAccountObservationsForSync(userId: string, { connectionId, externalAccountId, accountId }: LinkInput) {
      return db.select().from(pluggyObservations).where(and(eq(pluggyObservations.userId, userId), or(
        eq(pluggyObservations.accountId, accountId),
        and(eq(pluggyObservations.connectionId, connectionId), eq(pluggyObservations.externalAccountId, externalAccountId)),
      ))).orderBy(pluggyObservations.id);
    },

    async countPendingObservations(userId: string) {
      const [row] = await db.select({ count: count() }).from(pluggyObservations).where(awaitingReview(db, userId));
      return row?.count ?? 0;
    },

    listRefundedTransactionIds(userId: string) {
      return listRefundedTransactionIds(db, userId);
    },

    async listLinkedTransactionIds(userId: string, accountId: string | null, exceptObservationId: string) {
      return listLinkedTransactionIds(db, userId, accountId, exceptObservationId);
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
          awaitingReview(tx, userId), isNull(pluggyObservations.proposalContext),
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
          awaitingReview(tx, userId),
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
        finance: ReturnType<typeof createFinanceTransactionContext>, linkedElsewhere: ReadonlySet<string>) => Promise<{ value: T; transactionId?: string; /** Entry that no longer answers this movement. */ releasedId?: string }>,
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
          observationScope(userId, preview.observationId), eq(pluggyObservations.version, preview.observationVersion), awaitingReview(tx, userId),
        )).for("update");
        if (!observation) return { status: "stale" as const };
        const [link] = await tx.select({ id: pluggyAccountLinks.id }).from(pluggyAccountLinks).where(and(
          eq(pluggyAccountLinks.userId, userId), eq(pluggyAccountLinks.connectionId, observation.connectionId),
          eq(pluggyAccountLinks.externalAccountId, observation.externalAccountId), eq(pluggyAccountLinks.accountId, observation.accountId),
        ));
        if (!link) return { status: "stale" as const };
        await tx.update(pluggySettings).set({ reconciliationEnabled: settings.reconciliationEnabled })
          .where(settingsRevision(userId, settings.revision));
        const result = await apply(preview, observation, createFinanceTransactionContext(tx),
          await listLinkedTransactionIds(tx, userId, preview.action === "refund" ? null : observation.accountId, observation.id));
        const transactionId = result.transactionId ?? null;
        // The entry leaves a movement that was withdrawn, or that belongs to a replaced connection, and follows this one.
        // The old movement is left undecided, so it is asked about again if the bank ever reports both.
        // A refunded entry leaves every movement, in any account.
        if (transactionId) await tx.update(pluggyObservations).set({ linkedTransactionId: null, state: "unmatched", version: nextVersion }).where(and(
          eq(pluggyObservations.userId, userId), result.releasedId ? undefined : or(eq(pluggyObservations.accountId, observation.accountId), and(
            eq(pluggyObservations.connectionId, observation.connectionId), eq(pluggyObservations.externalAccountId, observation.externalAccountId))),
          eq(pluggyObservations.linkedTransactionId, result.releasedId ?? transactionId), ne(pluggyObservations.id, observation.id),
          or(isNotNull(pluggyObservations.removedAt), not(hasCurrentLink(tx))),
        ));
        await tx.update(pluggyReviewPreviews).set({ consumedAt: sql`now()`, transactionId }).where(previewScope(userId, previewId));
        await tx.update(pluggyObservations).set({
          version: nextVersion,
          // Without its entry the movement is decided again. One the bank withdrew stays out of the queue until it returns.
          ...(result.releasedId ? { linkedTransactionId: null, state: "unmatched" as const,
            candidates: observation.candidates.filter(candidate => candidate.transactionId !== result.releasedId) }
          : preview.action !== "defer" ? { state: "resolved" as const, linkedTransactionId: transactionId ?? observation.linkedTransactionId } : { deferredUntil: sql`now() + interval '7 days'` }),
        }).where(observationScope(userId, preview.observationId));
        return { status: "applied" as const, value: result.value, transactionId };
      });
    },
  };
}
