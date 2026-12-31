import { createDatabase, createFinanceRepository, createPluggyManualGuard, createPluggyRepository } from "@finance/db";
import { FinanceService } from "@finance/domain";

const globalFinance = globalThis as typeof globalThis & {
  marvinFinance?: FinanceService;
  marvinRepository?: ReturnType<typeof createFinanceRepository>;
  marvinPluggyRepository?: ReturnType<typeof createPluggyRepository>;
  marvinPluggyManualGuard?: ReturnType<typeof createPluggyManualGuard>;
  marvinPool?: { end(): Promise<void> };
};

export function financeApplication() {
  if (!globalFinance.marvinFinance || !globalFinance.marvinRepository) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL não configurado");
    const { db, pool } = createDatabase(connectionString, { connectionTimeoutMillis: 5_000, statement_timeout: 60_000 });
    globalFinance.marvinPool = pool;
    globalFinance.marvinRepository = createFinanceRepository(db);
    globalFinance.marvinPluggyRepository = createPluggyRepository(db);
    globalFinance.marvinPluggyManualGuard = createPluggyManualGuard(db);
    globalFinance.marvinFinance = new FinanceService(globalFinance.marvinRepository);
  }
  return {
    service: globalFinance.marvinFinance,
    repository: globalFinance.marvinRepository,
    pluggyRepository: globalFinance.marvinPluggyRepository,
    pluggyManualGuard: globalFinance.marvinPluggyManualGuard,
  };
}
