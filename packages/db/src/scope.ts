import { sql } from "drizzle-orm";
import type { SpaceRole } from "@finance/contracts";
import { canWriteSpace, spaceForbidden, spaceReadOnly } from "@finance/domain";
import type { Database } from "./client.js";

export type FinanceScope = {
  spaceId: string;
  /**
   * A participant is checked again inside each transaction. `system` is the Web's own scheduled work.
   * `maintenance` is for operational commands that connect as the schema owner, where row security does not apply.
   */
  actor: { userId: string } | "system" | "maintenance";
};

type TransactionConfig = Parameters<Database["transaction"]>[1];

/** The single entry to financial data: a transaction bound to one space and to the actor's current role. */
export async function runInFinanceSpace<T>(db: Database, scope: FinanceScope, work: (tx: Database) => Promise<T>, config?: TransactionConfig): Promise<T> {
  try {
    return await db.transaction(async tx => {
      await enterFinanceSpace(tx, scope);
      return work(tx);
    }, config);
  } catch (error) {
    throw isReadOnlyViolation(error) ? spaceReadOnly() : error;
  }
}

function isReadOnlyViolation(error: unknown) {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ((current as { code?: unknown }).code === "25006") return true;
  }
  return false;
}

async function enterFinanceSpace(tx: Database, { spaceId, actor }: FinanceScope): Promise<void> {
  const userId = typeof actor === "object" ? actor.userId : null;
  const { rows: [state] } = await tx.execute<{ isolated: boolean; role: SpaceRole | null }>(sql`
    SELECT set_config('app.space_id', ${spaceId}, true), row_security_active('accounts') AS isolated,
      (SELECT m.role FROM space_members m JOIN auth_users u ON u.id = m.user_id AND u.is_active
        WHERE m.space_id = ${spaceId}::uuid AND m.user_id = ${userId}::uuid) AS role`);
  if (actor !== "maintenance" && !state?.isolated) {
    // A superuser or the schema owner would silently read every space.
    throw new Error("A conexão da aplicação ignora o isolamento entre espaços. Use a role marvin_app em DATABASE_URL.");
  }
  if (userId === null) return;
  if (!state?.role) throw spaceForbidden();
  if (!canWriteSpace(state.role)) await tx.execute(sql`SET TRANSACTION READ ONLY`);
}
