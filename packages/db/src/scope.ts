import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import type { SpaceRole } from "@finance/contracts";
import { canWriteSpace, spaceForbidden, spaceReadOnly } from "@finance/domain";
import type { Database } from "./client.js";
import * as schema from "./schema/index.js";

/** `service` stands for the installation owner, for whom the service credentials act. */
export type Participant = { userId: string } | "service";

/**
 * A participant is checked again inside each transaction, and a null space stands for their own one.
 * `system` is the Web's own scheduled work. `maintenance` is for operational commands that connect as the schema owner,
 * where row security does not apply.
 */
export type FinanceScope = { spaceId: string | null; actor: Participant } | { spaceId: string; actor: "system" | "maintenance" };

/** The first space someone administered. It cannot be left, and one received from another person, even if older, does not replace it. */
export const defaultSpace = (userId: SQL) => sql`(SELECT d.space_id FROM space_members d
  WHERE d.user_id = ${userId} AND d.role = 'owner' ORDER BY d.joined_at, d.space_id LIMIT 1)`;

/** The active participation (`m`) of a person (`u`) in a requested space, or in their own one. */
export const participation = (actor: Participant, spaceId: string | null) => sql`FROM auth_users u JOIN space_members m ON m.user_id = u.id
  WHERE u.is_active AND ${actor === "service" ? sql`u.owner` : sql`u.id = ${actor.userId}::uuid`}
    AND m.space_id = ${spaceId === null ? defaultSpace(sql`u.id`) : sql`${spaceId}::uuid`}`;

type TransactionConfig = Parameters<Database["transaction"]>[1];

/** The single entry to financial data: a transaction bound to one space and to the actor's current role. */
export async function runInFinanceSpace<T>(db: Database, scope: FinanceScope, work: (tx: Database) => Promise<T>, config?: TransactionConfig): Promise<T> {
  const client = await (db as Database & { $client: Pool }).$client.connect();
  let finished = false;
  // Parallel work can outlive a failed transaction. Without this, its next query would run inside whatever uses the connection next.
  const query = (...args: unknown[]) => finished ? Promise.reject(new Error("A transação financeira já terminou."))
    : (client.query as (...args: unknown[]) => unknown)(...args);
  try {
    return await drizzle({ query } as unknown as PoolClient, { schema }).transaction(async tx => {
      await enterFinanceSpace(tx, scope, config?.accessMode === "read only");
      return work(tx);
    }, config);
  } catch (error) {
    throw isReadOnlyViolation(error) ? spaceReadOnly() : error;
  } finally {
    finished = true;
    client.release();
  }
}

function isReadOnlyViolation(error: unknown) {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ((current as { code?: unknown }).code === "25006") return true;
  }
  return false;
}

async function enterFinanceSpace(tx: Database, { spaceId, actor }: FinanceScope, readOnly: boolean): Promise<void> {
  const enter = (space: SQL) => sql`SELECT set_config('app.space_id', ${space}, true), row_security_active('accounts') AS isolated`;
  const system = actor === "system" || actor === "maintenance";
  // The shared lock makes a revocation wait for writes in progress, so none lands after it is confirmed.
  const { rows: [state] } = await tx.execute<{ isolated: boolean; role?: SpaceRole }>(system ? enter(sql`${spaceId}`)
    : sql`${enter(sql`m.space_id::text`)}, m.role ${participation(actor, spaceId)}${readOnly ? sql`` : sql` FOR SHARE OF m, u`}`);
  if (!state) throw spaceForbidden();
  if (actor !== "maintenance" && !state.isolated) {
    // A superuser or the schema owner would silently read every space.
    throw new Error("A conexão da aplicação ignora o isolamento entre espaços. Use a role marvin_app em DATABASE_URL.");
  }
  if (!system && !canWriteSpace(state.role!)) await tx.execute(sql`SET TRANSACTION READ ONLY`);
}
