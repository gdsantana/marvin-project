import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { Pool, escapeIdentifier } from "pg";
import { FinanceService } from "@finance/domain";
import { createAuthRepository, provisionOwner } from "./auth.js";
import { createDatabase } from "./client.js";
import { provisionDatabaseRoles } from "./database-roles.js";
import { migrateDatabase } from "./migrate-database.js";
import { createPluggyManualGuard } from "./pluggy-manual.js";
import { createPluggyRepository } from "./pluggy.js";
import { createFinanceRepository } from "./repositories.js";
import type { FinanceScope } from "./scope.js";
import { createSpaceRepository } from "./spaces.js";
import { applyMigrations, testDatabaseUrl } from "./test-database.js";
import { wipeFinancialData } from "./wipe.js";

/** Roles are cluster-global, so these tests need a disposable cluster and remove both roles at the end. */
async function createRolesDatabase() {
  const admin = new Pool({ connectionString: testDatabaseUrl });
  const roles = () => admin.query("SELECT 1 FROM pg_roles WHERE rolname IN ('marvin_app', 'marvin_migrator')");
  if ((await roles()).rowCount) {
    await admin.end();
    throw new Error("Use an isolated cluster without existing Marvin roles");
  }
  const name = `roles_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${escapeIdentifier(name)}`);
  const url = new URL(testDatabaseUrl!);
  url.pathname = `/${name}`;
  const operator = new Pool({ connectionString: url.href });
  return {
    name, url: url.href, operator, roles,
    async close() {
      await operator.end();
      // PostgreSQL waits for closing connections here. WITH (FORCE) would kill them and crash their pool.
      await admin.query(`DROP DATABASE ${escapeIdentifier(name)}`);
      await admin.query("DROP ROLE IF EXISTS marvin_app, marvin_migrator");
      await admin.end();
    },
  };
}

describe("runtime role on a migrated database", { skip: !testDatabaseUrl }, () => {
  const appPassword = "app-test-password-" + "a".repeat(32), migrationPassword = "migration-test-password-" + "b".repeat(32);
  const ownerPassword = "a long test password";
  const meta = { occurredOn: "2026-01-05", description: "Role fixture", source: "manual" as const, reviewStatus: "confirmed" as const };
  let database: Awaited<ReturnType<typeof createRolesDatabase>>;
  let app: ReturnType<typeof createDatabase>, migrator: ReturnType<typeof createDatabase>;
  let service: FinanceService;
  let auth: ReturnType<typeof createAuthRepository>;
  let pluggy: ReturnType<typeof createPluggyRepository>;
  let scope: FinanceScope;
  let ownerId: string, category: string, provisioningOutput: string;
  const connection = (user: string, password: string) => {
    const result = new URL(database.url);
    result.username = user; result.password = password;
    return result.href;
  };

  before(async () => {
    database = await createRolesDatabase();
    const folder = await mkdtemp(join(tmpdir(), "marvin-role-test-"));
    try {
      const credentials = join(folder, "credentials.json");
      await writeFile(credentials, JSON.stringify({ appPassword, migrationPassword }), { mode: 0o600 });
      provisioningOutput = execFileSync(process.execPath, ["--import", "tsx", "src/provision-roles.ts", "--credentials-file", credentials], {
        cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, DATABASE_ADMIN_URL: database.url }, encoding: "utf8",
      });
    } finally { await rm(folder, { recursive: true, force: true }); }
    await migrateDatabase(connection("marvin_migrator", migrationPassword));
    app = createDatabase(connection("marvin_app", appPassword));
    migrator = createDatabase(connection("marvin_migrator", migrationPassword));
    await provisionOwner(migrator.db, "owner", ownerPassword);
    ownerId = (await migrator.pool.query("SELECT id FROM auth_users")).rows[0].id;
    const access = (await createSpaceRepository(app.db).access(ownerId))!;
    assert.equal(access.role, "owner");
    scope = { spaceId: access.spaceId, actor: { userId: ownerId } };
    auth = createAuthRepository(app.db); pluggy = createPluggyRepository(app.db, scope);
    service = new FinanceService(createFinanceRepository(app.db, scope));
    category = await service.createCategory({ name: "General", type: "expense", parentId: null }, "category");
    assert.equal((await pluggy.saveSettings(ownerId, null, pluggySettings))?.revision, 1);
  });
  after(async () => {
    await app?.pool.end(); await migrator?.pool.end();
    await database?.close();
  });

  const pluggySettings = {
    clientId: randomUUID(), encryptedSecret: `1.${"a".repeat(16)}.${"b".repeat(22)}.YQ`,
    reconciliationEnabled: true, fromOn: "2026-01-01",
  };
  const account = (type: "checking" | "savings" | "investment", openingBalanceMinor = 100000n, institutionId: string | null = null) => service.createAccount({
    name: type, type, currency: "BRL", openingBalanceMinor, openingDate: "2026-01-01", institutionId,
  }, randomUUID());
  const revision = async () => (await pluggy.getSettings(ownerId))!.revision;

  /** A connection with one linked account and one collected expense waiting for review. */
  async function pendingObservation() {
    const accountId = await account("checking");
    const connection = (await pluggy.addConnection(ownerId, await revision(), { itemId: randomUUID(), name: "Synthetic institution" }))!;
    const link = { connectionId: connection.id, externalAccountId: randomUUID(), accountId };
    assert.equal(await pluggy.saveAccountLinks(ownerId, await revision(), [link]), true);
    const lease = (await pluggy.claimConnection(ownerId, connection.id, await revision()))!;
    const observedAt = new Date();
    const observation = {
      externalTransactionId: randomUUID(), bookedOn: "2026-01-04", occurredOn: "2026-01-04", observedAt,
      amountMinor: -125n, description: "Synthetic expense", kind: "expense" as const, status: "posted" as const,
      state: "missing_local" as const, candidates: [], fingerprint: "a".repeat(64),
    };
    type Values = Parameters<typeof pluggy.saveAccountSync>[4][number]["values"];
    const stored = async () => (await pluggy.listAccountObservationsForSync(ownerId, link))[0]!;
    const sync = async (change: Partial<Values> = {}, token = lease) =>
      pluggy.saveAccountSync(ownerId, await revision(), token, link, [{ stored: await stored() ?? null, values: { ...observation, ...change } }], observedAt);
    assert.equal(await sync(), true);
    const pending = async () => (await pluggy.listObservations(ownerId)).filter(row => row.accountId === accountId);
    return { accountId, connection, link, lease, observedAt, sync, stored, pending };
  }
  async function expensePreview(fixture: Awaited<ReturnType<typeof pendingObservation>>) {
    const observation = await fixture.stored();
    const preview = (await pluggy.createPreview(ownerId, {
      observationId: observation.id, observationVersion: observation.version, action: "create", payload: { operation: "expense" }, payloadHash: "c".repeat(64),
    }))!;
    const commit = (afterWrite?: () => never) => pluggy.commitPreview(ownerId, preview.id, async (_preview, _observation, finance) => {
      const created = await new FinanceService({ transaction: work => work(finance) }).createExpense({
        ...meta, source: "import", accountId: fixture.accountId, amountMinor: "125", paymentMethod: "debit", allocations: [{ categoryId: category, amountMinor: "125" }],
      }, preview.id);
      afterWrite?.();
      return { value: created, transactionId: created.value.id };
    });
    return { preview, commit };
  }

  test("provisioning and migrations can run again, hide the passwords and refuse the runtime role", async () => {
    assert.ok(!provisioningOutput.includes(appPassword) && !provisioningOutput.includes(migrationPassword));
    await migrateDatabase(connection("marvin_migrator", migrationPassword));
    await provisionDatabaseRoles(database.operator, { appPassword, migrationPassword });
    await assert.rejects(migrateDatabase(connection("marvin_app", appPassword)), /marvin_migrator/);
  });

  test("runtime cannot change structure, history or credentials", async () => {
    await migrator.pool.query("CREATE TABLE public.future_table (id integer)");
    for (const query of [
      "CREATE TABLE public.forbidden (id integer)", "CREATE TEMP TABLE forbidden (id integer)",
      "ALTER TABLE accounts ADD COLUMN forbidden integer", "TRUNCATE accounts",
      "DROP TABLE accounts", "CREATE ROLE forbidden_role", "SET ROLE marvin_migrator", "GRANT marvin_migrator TO marvin_app",
      "SELECT * FROM drizzle.__drizzle_migrations", "SELECT * FROM public.future_table",
      "UPDATE auth_users SET password_hash = 'forbidden'", "UPDATE accounts SET name = 'forbidden'",
      "DELETE FROM transactions", "UPDATE account_entries SET amount_minor = 1", "DELETE FROM pluggy_observations",
      "UPDATE investment_positions SET cash_minor = 1", "DELETE FROM investment_positions",
      "ALTER TABLE account_entries DISABLE TRIGGER ALL",
    ]) await assert.rejects(app.pool.query(query), { code: "42501" }, query);
    await migrator.pool.query("DROP TABLE public.future_table");
  });

  test("runtime signs the owner in, saves preferences and signs out", async () => {
    const login = await auth.login("owner", ownerPassword);
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") throw new Error("login failed");
    assert.equal((await auth.readSession(login.token))?.username, "owner");
    const preferences = { cycleStartDay: 21, periodMode: "financial" as const };
    assert.deepEqual(await auth.updateDashboardPreferences(ownerId, preferences), preferences);
    await auth.revokeSession(login.token);
    assert.equal(await auth.readSession(login.token), null);
  });

  test("runtime records every ledger operation", async () => {
    const checking = await account("checking"), savings = await account("savings", 0n);
    const card = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "card");
    await service.createIncome({ ...meta, accountId: checking, amountMinor: "1000", categoryId: null }, "income");
    await service.createExpense({ ...meta, accountId: checking, amountMinor: "500", paymentMethod: "debit", allocations: [{ categoryId: category, amountMinor: "500" }] }, "expense");
    await service.createTransfer({ ...meta, fromAccountId: checking, toAccountId: savings, amountMinor: "200" }, "transfer");
    const buy = () => service.createCreditPurchase({ ...meta, cardAccountId: card, totalAmountMinor: "1200", installmentCount: 2, allocations: [{ categoryId: category, amountMinor: "1200" }] }, "purchase");
    const purchase = await buy();
    assert.equal((await buy()).replayed, true);
    await service.createRefund({ ...meta, originalTransactionId: purchase.value.transaction.id, accountId: card, amountMinor: "100" }, "refund");
    const { statementId } = purchase.value.items[0]!;
    await service.closeStatement(statementId, "close");
    await service.payStatement({ ...meta, statementId, fromAccountId: checking, amountMinor: "100" }, "payment");
    await service.correctOpeningBalance({ accountId: card, expectedOpeningBalanceMinor: "0", openingBalanceMinor: "-4500", reason: "Corrigir abertura" }, "opening-correction");
    assert.equal(await service.accountBalance(checking), 100000n + 1000n - 500n - 200n - 100n);
    assert.equal(await service.accountBalance(savings), 200n);
    assert.equal(await service.accountBalance(card), -4500n - 1200n + 100n + 100n);
  });

  test("runtime records positions, the reserve and lots, and sells a lot only once", async () => {
    const institutionId = await service.createInstitution({ name: "Broker" }, "broker");
    const checking = await account("checking"), broker = await account("investment", 0n, institutionId);
    const position = { accountId: broker, referenceOn: "2026-01-05", cashMinor: "0", byCategory: { stocks: "50" }, purpose: { reserveByCategory: { fixed_income: "20" } } };
    const positionId = await service.recordInvestmentPosition(position, "position", "hermes");
    const version = await service.configureReserve({ goalMinor: "40", essentialCategoryIds: [], version: null }, "goal", "manual");
    const { reserve, portfolio } = (await service.monthlySummary("2026-01-01", "2026-01-31")).investments!;
    assert.equal(reserve.settings.version, version);
    assert.equal(reserve.progressBasisPoints, "5000");
    assert.equal(portfolio.strategic.amountMinor, "50");
    assert.deepEqual(portfolio.reserve.byCategory, { fixed_income: "20" });

    // A position informed before lots existed becomes the opening lot, without moving its cash twice.
    const command = { version: 0, on: "2026-01-05", reference: "Extrato" };
    const assetId = await service.createInvestmentAsset({ name: "Empresa", type: "ON", category: "stocks" }, "asset", "manual");
    await service.createTransfer({ ...meta, fromAccountId: checking, toAccountId: broker, amountMinor: "50" }, "legacy-transfer");
    const basePositionId = await service.recordInvestmentPosition({ ...position, replacesId: positionId, byCategory: { stocks: "50", fixed_income: "0", crypto: "0", real_estate_funds: "0" } }, "legacy-position", "manual");
    const open = () => service.recordLot({ ...command, accountId: broker, action: { kind: "opening", assetId, basePositionId,
      contractedOn: command.on, amountMinor: "50", valueMinor: "50", reconcileDebitMinor: "50", feeMinor: "0",
      quantity: "1", purpose: "strategic", liquidity: "D+2", immediate: false } }, "legacy-opening", "manual");
    assert.equal(await open(), await open());
    assert.equal(await service.accountBalance(broker), 0n);
    assert.equal((await service.investmentLots(broker)).history[0]!.effect.cashMinor, "-50");
    assert.equal((await service.investmentPositionHistory(broker))[0]!.locked, true);

    const lots = await account("investment", 0n, institutionId);
    const lotId = await service.recordLot({ ...command, accountId: lots, action: { kind: "buy", bankId: checking, contractedOn: command.on,
      assetId, amountMinor: "99", feeMinor: "1", quantity: "1", purpose: "strategic", liquidity: "D+2", immediate: false } }, "lots-buy", "hermes");
    const sales = await Promise.allSettled(["first", "second"].map(key => service.recordLot({ ...command, accountId: lots, version: 1, action: {
      kind: "exit", reason: "sale", tradedOn: command.on, grossMinor: "120", feeMinor: "0", taxMinor: "0", lots: [{ lotId, quantity: "1", grossMinor: "120" }],
    } }, key, "manual")));
    assert.equal(sales.filter(row => row.status === "fulfilled").length, 1);
    assert.equal((await service.investmentLots(lots)).lots[0]!.realizedMinor, "20");
    assert.equal(await service.accountBalance(lots), 120n);
  });

  test("Pluggy settings and links refuse outdated revisions and belong to one user", async () => {
    assert.equal(await pluggy.saveSettings(ownerId, null, pluggySettings), null);
    assert.equal(await pluggy.getSettings(randomUUID()), null);
    const start = await revision();
    const connection = (await pluggy.addConnection(ownerId, start, { itemId: randomUUID(), name: "Synthetic institution" }))!;
    const link = { connectionId: connection.id, externalAccountId: randomUUID(), accountId: await account("checking") };
    assert.equal(await pluggy.saveAccountLinks(ownerId, start, [link]), false);
    assert.equal(await pluggy.saveAccountLinks(ownerId, start + 1, [link]), true);
    assert.equal(await revision(), start + 2);
    assert.equal(await pluggy.saveAccountLinks(ownerId, start + 2, [link]), true);
    assert.equal(await revision(), start + 2, "saving the same links must not invalidate a sync in progress");
  });

  test("linked accounts can be swapped or removed, restart collection and are never shared", async () => {
    const { link, connection } = await pendingObservation();
    const second = { ...link, externalAccountId: randomUUID(), accountId: await account("savings") };
    assert.equal(await pluggy.saveAccountLinks(ownerId, await revision(), [second]), true);
    const links = async () => (await pluggy.listAccountLinks(ownerId)).filter(row => row.connectionId === connection.id);
    const accountOf = async (externalAccountId: string) => (await links()).find(row => row.externalAccountId === externalAccountId)?.accountId;
    const initial = await links();
    assert.ok(initial.some(row => row.checkpointAt));
    assert.equal(await pluggy.saveAccountLinks(ownerId, await revision(), [{ ...link, accountId: second.accountId }, second]), false);
    assert.deepEqual(await links(), initial);
    assert.equal(await pluggy.saveAccountLinks(ownerId, await revision(), [{ ...link, accountId: second.accountId }, { ...second, accountId: link.accountId }]), true);
    assert.equal(await accountOf(link.externalAccountId), second.accountId);
    assert.equal(await accountOf(second.externalAccountId), link.accountId);
    assert.ok((await links()).every(row => row.checkpointAt === null));
    assert.equal(await pluggy.saveAccountLinks(ownerId, await revision(), [{ ...second, accountId: null }]), true);
    assert.equal((await links()).length, 1);
  });

  test("a daily run and a connection are claimed by one worker at a time", async () => {
    const { connection, lease, sync, link, observedAt } = await pendingObservation();
    const start = async () => pluggy.startRun(ownerId, await revision(), randomUUID(), "2026-01-05");
    const run = await start();
    assert.equal(run.status, "claimed");
    if (run.status !== "claimed") throw new Error("Pluggy run not claimed");
    assert.equal((await start()).status, "existing");
    const finish = (token: string) => pluggy.finishRun(ownerId, run.run.requestId, token, { status: "succeeded", retrieved: 1, pending: 1 });
    assert.equal(await finish(randomUUID()), null);
    assert.equal((await finish(run.run.leaseToken))?.status, "succeeded");

    const claim = async () => pluggy.claimConnection(ownerId, connection.id, await revision());
    assert.equal(await claim(), null);
    assert.equal(await sync({ fingerprint: "b".repeat(64) }, randomUUID()), false);
    const checkpoint = (await pluggy.listAccountLinks(ownerId)).find(row => row.externalAccountId === link.externalAccountId)?.checkpointAt;
    assert.equal(checkpoint?.toISOString(), observedAt.toISOString());
    await pluggy.releaseConnection(ownerId, connection.id, lease);
    assert.ok(await claim());
  });

  test("context survives an unchanged movement, and outdated proposals or writes are refused", async () => {
    const { sync, stored, pending, link, lease, observedAt } = await pendingObservation();
    const observation = await stored();
    assert.equal(observation.version, 1);
    assert.equal((await pluggy.saveProposal(ownerId, observation.id, 1, "Synthetic context"))?.version, 2);
    assert.equal(await pluggy.saveProposal(ownerId, observation.id, 1, "Stale context"), null);
    assert.equal(await pluggy.saveProposal(ownerId, observation.id, 2, "Second context"), null, "o agente não troca o contexto já sugerido");
    assert.equal((await pending())[0]?.proposalContext, "Synthetic context");
    assert.equal((await pluggy.listObservations(ownerId, { withoutContext: true })).some(row => row.id === observation.id), false);
    const { id, userId: _user, connectionId: _connection, externalAccountId: _external, accountId: _account, version, proposalContext: _context, ...values } = observation;
    const checkpoint = async () => (await pluggy.listAccountLinks(ownerId)).find(row => row.externalAccountId === link.externalAccountId)?.checkpointAt?.toISOString();
    const late = [{ stored: { id, version }, values: { ...values, amountMinor: -1n } }, { stored: null, values: { ...values, externalTransactionId: randomUUID() } }];
    const revisionNow = await revision();
    await assert.rejects(pluggy.saveAccountSync(ownerId, revisionNow, lease, link, late, new Date(observedAt.getTime() + 60_000)), /mudou durante a coleta/);
    assert.deepEqual([(await stored()).amountMinor, (await pluggy.listAccountObservationsForSync(ownerId, link)).length, await checkpoint()], [-125n, 1, observedAt.toISOString()], "nada da rodada é gravado, nem o checkpoint");
    assert.equal(await sync({ status: "open_bill", description: "Better description", fingerprint: "c".repeat(64) }), true);
    assert.equal((await stored()).proposalContext, "Synthetic context");
    assert.equal(await sync({ fingerprint: "b".repeat(64), amountMinor: -126n }), true);
    assert.equal((await stored()).proposalContext, null);
  });

  test("a confirmed preview records the expense once, even after a rollback or two clicks", async () => {
    const fixture = await pendingObservation(), { preview, commit } = await expensePreview(fixture);
    const balance = () => service.accountBalance(fixture.accountId);
    await assert.rejects(commit(() => { throw new Error("rollback candidate"); }), /rollback candidate/);
    assert.equal(await balance(), 100000n);
    const results = await Promise.all([commit(), commit()]);
    assert.deepEqual(results.map(result => result.status).sort(), ["applied", "replayed"]);
    assert.equal(await balance(), 100000n - 125n);
    assert.equal((await pluggy.commitPreview(ownerId, preview.id, () => { throw new Error("duplicate"); })).status, "replayed");
  });

  test("a preview becomes stale when the evidence or the settings change after it", async () => {
    const changedEvidence = await pendingObservation(), first = await expensePreview(changedEvidence);
    assert.equal(await changedEvidence.sync({ fingerprint: "b".repeat(64), amountMinor: -999n }), true);
    assert.equal((await first.commit()).status, "stale");
    const changedSettings = await pendingObservation(), second = await expensePreview(changedSettings);
    assert.ok(await pluggy.saveSettings(ownerId, await revision(), pluggySettings));
    assert.equal((await second.commit()).status, "stale");
    assert.equal((await changedSettings.pending()).length, 1);
    assert.ok(await pluggy.saveSettings(ownerId, await revision(), { ...pluggySettings, fromOn: "2026-01-05" }));
    assert.deepEqual(await changedSettings.pending(), [], "a data de início tira da fila o que veio antes");
    assert.ok(await pluggy.saveSettings(ownerId, await revision(), pluggySettings));
    for (const { accountId } of [changedEvidence, changedSettings]) assert.equal(await service.accountBalance(accountId), 100000n);
  });

  test("a resolved observation leaves the queue and warns about a manual duplicate", async () => {
    const fixture = await pendingObservation(), { commit } = await expensePreview(fixture);
    const { transactionId } = await commit() as { transactionId: string };
    const candidates = [{ transactionId, occurredOn: "2026-01-05", amountMinor: "-125", description: "Synthetic expense", score: 65, reasons: ["Valor exato"] }];
    const guard = createPluggyManualGuard(app.db, scope);
    const manual = { accountId: fixture.accountId, kind: "expense", amountMinor: -125n, occurredOn: "2026-01-05" } as const;
    const duplicate = await guard(manual, () => false, () => { throw new Error("unexpected write"); });
    assert.ok(duplicate.type === "duplicate");
    assert.deepEqual(duplicate.evidence.matches.map(match => match.transactionId), [transactionId]);
    assert.deepEqual(await guard({ ...manual, idempotencyKey: "new-guard-test" }, () => true, async () => "confirmed"), { type: "completed", value: "confirmed" });
    assert.deepEqual(await guard({ ...manual, amountMinor: -126n }, () => false, async () => "distinct"), { type: "completed", value: "distinct" });

    assert.deepEqual(await fixture.pending(), []);
    const resolved = await fixture.stored();
    assert.equal(resolved.state, "resolved");
    assert.equal(await fixture.sync({ fingerprint: "b".repeat(64), state: "divergence", candidates, linkedTransactionId: transactionId }), true);
    const [reopened] = await fixture.pending();
    assert.equal(reopened?.version, resolved.version + 1);
    assert.equal(reopened.linkedTransactionId, transactionId);
  });

  test("wiping needs the migration role and confirmation, and keeps login, categories and connections", async () => {
    const { connection } = await pendingObservation();
    const login = await auth.login("owner", ownerPassword);
    assert.ok(login.status === "authenticated");
    const preserved = async () => (await migrator.pool.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.categories c) AS categories,
      (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS migrations`)).rows[0];
    const kept = await preserved(), accounts = await service.listAccounts();
    assert.equal(await wipeFinancialData(migrator.db, async () => false), false);
    await assert.rejects(wipeFinancialData(app.db, async () => true), /marvin_migrator/);
    assert.deepEqual(await service.listAccounts(), accounts);

    assert.equal(await wipeFinancialData(migrator.db, async target => target.database === database.name), true);
    assert.deepEqual(await service.listAccounts(), []);
    assert.deepEqual(await service.transactionHistory("2026-01-01", "2026-01-31"), []);
    assert.equal((await migrator.pool.query("SELECT id FROM investment_positions")).rowCount, 0);
    assert.deepEqual(await pluggy.listAccountLinks(ownerId), []);
    assert.equal((await pluggy.getStatus(ownerId))?.lastRunAt ?? null, null);
    assert.deepEqual(await preserved(), kept);
    assert.equal((await pluggy.getSettings(ownerId))?.encryptedSecret, pluggySettings.encryptedSecret);
    assert.ok((await pluggy.listConnections(ownerId)).some(row => row.id === connection.id));
    assert.equal((await auth.readSession(login.token))?.username, "owner");
    await account("checking");
    assert.equal((await service.listAccounts()).length, 1);
  });
});

test("legacy ownership adoption is explicit, atomic and preserves financial rows", { skip: !testDatabaseUrl }, async () => {
  const { operator: legacy, roles, close } = await createRolesDatabase();
  try {
    await applyMigrations(legacy);
    await legacy.query("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)");
    const id = randomUUID();
    await legacy.query("INSERT INTO institutions(id, name, space_id) SELECT $1, 'Existing institution', id FROM financial_spaces", [id]);
    const passwords = { appPassword: "a".repeat(64), migrationPassword: "b".repeat(64) };
    await assert.rejects(provisionDatabaseRoles(legacy, passwords), /adopt-existing/);
    assert.equal((await roles()).rowCount, 0);
    await provisionDatabaseRoles(legacy, { ...passwords, adoptExisting: true });
    assert.equal((await legacy.query("SELECT name FROM institutions WHERE id = $1", [id])).rows[0].name, "Existing institution");
    assert.equal((await legacy.query("SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'institutions'")).rows[0].tableowner, "marvin_migrator");
    await legacy.query("GRANT marvin_migrator TO marvin_app");
    await assert.rejects(provisionDatabaseRoles(legacy, { ...passwords, rotatePasswords: true }), /incompatíveis/);
  } finally {
    await close();
  }
});
