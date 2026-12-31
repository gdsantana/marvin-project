import { and, eq, isNotNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { TransactionContext } from "@finance/domain";
import type { Database } from "./client.js";
import type { FinanceScope } from "./scope.js";
import { createFinanceTransactionContext, serializableFinanceTransaction } from "./repositories.js";
import { accountEntries, authUsers, idempotencyClaims, pluggyAccountLinks, pluggyObservations, pluggySettings, transactions } from "./schema/index.js";

export type PluggyManualEvidence = {
  userId: string;
  revision: number;
  matches: { transactionId: string; occurredOn: string; amountMinor: string }[];
  observationVersions: { id: string; version: number }[];
};

type GuardInput = {
  accountId: string;
  amountMinor: bigint;
  occurredOn: string;
  kind: "income" | "expense";
  idempotencyKey?: string;
};

export function createPluggyManualGuard(db: Database, space: FinanceScope) {
  return async function guard<T>(
    input: GuardInput,
    confirms: (evidence: PluggyManualEvidence) => boolean,
    work: (tx: TransactionContext) => Promise<T>,
  ) {
    return serializableFinanceTransaction(db, space, async tx => {
      const finish = async () => ({ type: "completed" as const, value: await work(createFinanceTransactionContext(tx)) });
      if (input.idempotencyKey) {
        const [previous] = await tx.select({ key: idempotencyClaims.idempotencyKey }).from(idempotencyClaims)
          .where(and(eq(idempotencyClaims.idempotencyKey, input.idempotencyKey), isNotNull(idempotencyClaims.result))).limit(1);
        if (previous) return finish();
      }
      // Any participant's link counts: they all write to the same shared account.
      const [scope] = await tx.select({ userId: pluggySettings.userId, revision: pluggySettings.revision })
        .from(pluggySettings)
        .innerJoin(authUsers, eq(authUsers.id, pluggySettings.userId))
        .innerJoin(pluggyAccountLinks, eq(pluggyAccountLinks.userId, pluggySettings.userId))
        .where(and(eq(authUsers.isActive, true), eq(pluggySettings.reconciliationEnabled, true),
          eq(pluggyAccountLinks.accountId, input.accountId))).limit(1);
      if (!scope) return finish();
      if (input.idempotencyKey) {
        await tx.update(pluggySettings).set({ reconciliationEnabled: sql`${pluggySettings.reconciliationEnabled}` })
          .where(eq(pluggySettings.userId, scope.userId));
      }

      const reversal = alias(transactions, "pluggy_reverse_guard");
      const date = sql<string>`coalesce(${pluggyObservations.occurredOn}, ${pluggyObservations.bookedOn})`;
      const rows = await tx.select({
        observationId: pluggyObservations.id,
        version: pluggyObservations.version,
        transactionId: transactions.id,
        occurredOn: transactions.occurredOn,
        amountMinor: accountEntries.amountMinor,
      }).from(pluggyObservations)
        .innerJoin(pluggyAccountLinks, and(eq(pluggyAccountLinks.userId, pluggyObservations.userId),
          eq(pluggyAccountLinks.accountId, pluggyObservations.accountId),
          eq(pluggyAccountLinks.connectionId, pluggyObservations.connectionId),
          eq(pluggyAccountLinks.externalAccountId, pluggyObservations.externalAccountId)))
        .innerJoin(transactions, eq(transactions.id, pluggyObservations.linkedTransactionId))
        .innerJoin(accountEntries, and(eq(accountEntries.transactionId, transactions.id), eq(accountEntries.accountId, input.accountId)))
        .where(and(eq(pluggyObservations.userId, scope.userId), eq(pluggyObservations.accountId, input.accountId),
          eq(accountEntries.amountMinor, input.amountMinor),
          eq(transactions.kind, input.kind),
          sql`(${date} BETWEEN ${input.occurredOn}::date - 3 AND ${input.occurredOn}::date + 3
            OR ${transactions.occurredOn} BETWEEN ${input.occurredOn}::date - 3 AND ${input.occurredOn}::date + 3)`,
          notExists(tx.select({ id: reversal.id }).from(reversal).where(and(
            eq(reversal.relatedTransactionId, transactions.id), eq(reversal.kind, "adjustment"),
          )))))
        .orderBy(transactions.id);
      if (!rows.length) return finish();
      const evidence = {
        ...scope,
        matches: rows.map(row => ({ transactionId: row.transactionId, occurredOn: row.occurredOn, amountMinor: String(row.amountMinor) })),
        observationVersions: rows.map(row => ({ id: row.observationId, version: row.version })),
      };
      return confirms(evidence) ? finish() : { type: "duplicate" as const, evidence };
    });
  };
}
