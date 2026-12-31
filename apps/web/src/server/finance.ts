import { createDatabase, createFinanceRepository, createPluggyManualGuard, createPluggyRepository, createSpaceRepository, type FinanceScope } from "@finance/db";
import { FinanceService } from "@finance/domain";

export type FinanceApplication = {
  service: FinanceService;
  pluggyRepository?: ReturnType<typeof createPluggyRepository>;
  pluggyManualGuard?: ReturnType<typeof createPluggyManualGuard>;
};
export type FinanceRuntime = {
  spaces: ReturnType<typeof createSpaceRepository>;
  /** Nothing here outlives the request: each caller gets finances bound to its own space and participation. */
  forSpace(scope: FinanceScope): FinanceApplication;
};

const globalFinance = globalThis as typeof globalThis & { marvinFinanceRuntime?: FinanceRuntime };

function financeRuntime(): FinanceRuntime {
  if (globalFinance.marvinFinanceRuntime) return globalFinance.marvinFinanceRuntime;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL não configurado");
  const { db } = createDatabase(connectionString, { connectionTimeoutMillis: 5_000, statement_timeout: 60_000 });
  return globalFinance.marvinFinanceRuntime = {
    spaces: createSpaceRepository(db),
    forSpace: scope => ({
      service: new FinanceService(createFinanceRepository(db, scope)),
      pluggyRepository: createPluggyRepository(db, scope),
      pluggyManualGuard: createPluggyManualGuard(db, scope),
    }),
  };
}

export const spaceApplication = () => financeRuntime().spaces;
export const financeApplication = (scope: FinanceScope) => financeRuntime().forSpace(scope);
