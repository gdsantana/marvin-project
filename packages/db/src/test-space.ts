import type { Pool } from "pg";
import type { FinanceScope } from "./scope.js";

/** Test-only: binds a freshly migrated pool, including its next connections, to the space created by migration 0017. */
export async function bindMigratedSpace(pool: Pool): Promise<FinanceScope> {
  const { rows: [space] } = await pool.query("SELECT id FROM financial_spaces");
  await pool.query(`SET app.space_id = '${space.id}'`);
  pool.options.options = `${pool.options.options ?? ""} -c app.space_id=${space.id}`;
  return { spaceId: space.id, actor: "maintenance" };
}
