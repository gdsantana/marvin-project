import assert from "node:assert/strict";
import { test } from "node:test";
import { FinanceService, type FinanceRepository } from "@finance/domain";
import { createFinanceRepository } from "./repositories.js";
import { createTestSchema, testDatabaseUrl } from "./test-database.js";
import { bindMigratedSpace } from "./test-space.js";

test("summary retains one PostgreSQL snapshot while a concurrent income commits", { skip: !testDatabaseUrl }, async () => {
  const { db, pool, close } = await createTestSchema();
  try {
    const repository = createFinanceRepository(db, await bindMigratedSpace(pool));
    const writer = new FinanceService(repository);
    const accountId = await writer.createAccount({ name: "Snapshot", type: "checking", currency: "BRL", openingBalanceMinor: 1000n, openingDate: "2026-10-01", institutionId: null }, "snapshot-account");
    const income = { accountId, occurredOn: "2026-10-10", description: "Snapshot income", source: "manual" as const, reviewStatus: "confirmed" as const, categoryId: null };
    await writer.createIncome({ ...income, amountMinor: "500" }, "snapshot-before");
    let loads = 0;
    const interleaved: FinanceRepository = {
      transaction: (work, options) => repository.transaction(tx => work({ ...tx, reporting: {
        load: async period => {
          loads++;
          const snapshot = await tx.reporting.load(period);
          await writer.createIncome({ ...income, amountMinor: "100" }, "snapshot-concurrent");
          return snapshot;
        },
      } }), options),
    };
    const summary = await new FinanceService(interleaved).monthlySummary("2026-10-01", "2026-10-31");
    assert.equal(loads, 1);
    assert.equal(summary.incomeMinorByCurrency.BRL, "500");
    assert.equal(summary.balancesByCurrency.BRL, "1500");
    const after = await writer.monthlySummary("2026-10-01", "2026-10-31");
    assert.equal(after.incomeMinorByCurrency.BRL, "600");
    assert.equal(after.balancesByCurrency.BRL, "1600");
  } finally {
    await close();
  }
});
