import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Pool, escapeIdentifier } from "pg";
import { provisionDatabaseRoles } from "./database-roles.js";
import { migrateDatabase } from "./migrate-database.js";
import { createDatabase } from "./client.js";
import { createAuthRepository, provisionOwner } from "./auth.js";
import { createFinanceRepository } from "./repositories.js";
import { createSpaceRepository } from "./spaces.js";
import { createPluggyRepository } from "./pluggy.js";
import { createPluggyManualGuard } from "./pluggy-manual.js";
import { wipeFinancialData } from "./wipe.js";
import { FinanceService } from "@finance/domain";

const adminUrl = process.env.DATABASE_URL_TEST;

test("database roles isolate runtime from migrations and keep login and finance working", { skip: !adminUrl }, async () => {
  const admin = new Pool({ connectionString: adminUrl });
  assert.equal((await admin.query("SELECT 1 FROM pg_roles WHERE rolname IN ('marvin_app', 'marvin_migrator')")).rowCount, 0, "Use an isolated cluster without existing Marvin roles");
  const database = `roles_test_${randomUUID().replaceAll("-", "")}`;
  const appPassword = "app-test-password-" + "a".repeat(32);
  const migrationPassword = "migration-test-password-" + "b".repeat(32);
  const url = new URL(adminUrl!);
  url.pathname = `/${database}`;
  await admin.query(`CREATE DATABASE ${escapeIdentifier(database)}`);
  const operator = new Pool({ connectionString: url.href });
  const connection = (user: string, password: string) => {
    const result = new URL(url);
    result.username = user; result.password = password;
    return result.href;
  };
  let app: ReturnType<typeof createDatabase> | undefined;
  const temporary = await mkdtemp(join(tmpdir(), "marvin-role-test-"));
  const migrator = new Pool({ connectionString: connection("marvin_migrator", migrationPassword) });
  try {
    const credentialsPath = join(temporary, "credentials.json");
    await writeFile(credentialsPath, JSON.stringify({ appPassword, migrationPassword }), { mode: 0o600 });
    const output = execFileSync(process.execPath, ["--import", "tsx", "src/provision-roles.ts", "--credentials-file", credentialsPath], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...process.env, DATABASE_ADMIN_URL: url.href },
      encoding: "utf8",
    });
    assert.doesNotMatch(output, new RegExp(`${appPassword}|${migrationPassword}`));
    await migrateDatabase(connection("marvin_migrator", migrationPassword));
    await migrateDatabase(connection("marvin_migrator", migrationPassword));
    await provisionDatabaseRoles(operator, { appPassword, migrationPassword });
    await assert.rejects(migrateDatabase(connection("marvin_app", appPassword)), /marvin_migrator/);
    await migrator.query("CREATE TABLE public.future_table (id integer)");
    app = createDatabase(connection("marvin_app", appPassword));
    for (const query of [
      "CREATE TABLE public.forbidden (id integer)", "CREATE TEMP TABLE forbidden (id integer)",
      "ALTER TABLE accounts ADD COLUMN forbidden integer", "TRUNCATE accounts",
      "DROP TABLE accounts", "CREATE ROLE forbidden_role", "SET ROLE marvin_migrator", "GRANT marvin_migrator TO marvin_app",
      "SELECT * FROM drizzle.__drizzle_migrations", "SELECT * FROM public.future_table",
      "UPDATE auth_users SET password_hash = 'forbidden'", "DELETE FROM transactions", "DELETE FROM pluggy_observations",
      "ALTER TABLE account_entries DISABLE TRIGGER ALL",
    ]) await assert.rejects(app.pool.query(query), { code: "42501" });

    const management = createDatabase(connection("marvin_migrator", migrationPassword));
    try { await provisionOwner(management.db, "owner", "a long test password"); }
    finally { await management.pool.end(); }
    const auth = createAuthRepository(app.db);
    const login = await auth.login("owner", "a long test password");
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") throw new Error("login failed");
    const session = await auth.readSession(login.token);
    assert.equal(session?.username, "owner");
    assert.deepEqual(await auth.updateDashboardPreferences(session!.userId, { cycleStartDay: 21, periodMode: "financial" }), { cycleStartDay: 21, periodMode: "financial" });
    await auth.revokeSession(login.token);
    assert.equal(await auth.readSession(login.token), null);

    const access = (await createSpaceRepository(app.db).access(session!.userId))!;
    assert.equal(access.role, "owner");
    const scope = { spaceId: access.spaceId, actor: { userId: access.userId } };
    const service = new FinanceService(createFinanceRepository(app.db, scope));
    const checking = await service.createAccount({ name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null }, "role-checking");
    const savings = await service.createAccount({ name: "Savings", type: "savings", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "role-savings");
    const category = await service.createCategory({ name: "General", type: "expense", parentId: null }, "role-category");
    const card = await service.createAccount({ name: "Card", type: "credit_card", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null, cardSettings: { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" } }, "role-card");
    const meta = { occurredOn: "2026-01-05", description: "Role fixture", source: "manual" as const, reviewStatus: "confirmed" as const };
    await service.createIncome({ ...meta, accountId: checking, amountMinor: "1000", categoryId: null }, "role-income");
    await service.createExpense({ ...meta, accountId: checking, amountMinor: "500", paymentMethod: "debit", allocations: [{ categoryId: category, amountMinor: "500" }] }, "role-expense");
    await service.createTransfer({ ...meta, fromAccountId: checking, toAccountId: savings, amountMinor: "200" }, "role-transfer");
    const purchase = await service.createCreditPurchase({ ...meta, cardAccountId: card, totalAmountMinor: "1200", installmentCount: 2, allocations: [{ categoryId: category, amountMinor: "1200" }] }, "role-purchase");
    const replay = await service.createCreditPurchase({ ...meta, cardAccountId: card, totalAmountMinor: "1200", installmentCount: 2, allocations: [{ categoryId: category, amountMinor: "1200" }] }, "role-purchase");
    assert.equal(replay.replayed, true);
    await service.createRefund({ ...meta, originalTransactionId: purchase.value.transaction.id, accountId: card, amountMinor: "100" }, "role-refund");
    await service.closeStatement(purchase.value.items[0]!.statementId, "role-close");
    await service.payStatement({ ...meta, statementId: purchase.value.items[0]!.statementId, fromAccountId: checking, amountMinor: "100" }, "role-payment");
    assert.equal(await service.accountBalance(card), -1000n);
    await service.correctOpeningBalance({ accountId: card, expectedOpeningBalanceMinor: "0", openingBalanceMinor: "-4500", reason: "Corrigir abertura" }, "role-opening-correction");
    assert.equal(await service.accountBalance(card), -5500n);
    await assert.rejects(app.pool.query("UPDATE accounts SET name = 'forbidden' WHERE id = $1", [card]), { code: "42501" });
    const permissions = await app.pool.query("SELECT has_table_privilege(current_user, 'account_entries', 'UPDATE') AS mutable, has_schema_privilege(current_user, 'public', 'CREATE') AS ddl");
    assert.deepEqual(permissions.rows[0], { mutable: false, ddl: false });

    const institutionId = await service.createInstitution({ name: "Broker" }, "role-broker");
    const broker = await service.createAccount({ name: "Brokerage", type: "investment", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId }, "role-investment-account");
    const positionId = await service.recordInvestmentPosition({ accountId: broker, referenceOn: "2026-01-05", cashMinor: "0", byCategory: { stocks: "50" }, purpose: { reserveByCategory: { fixed_income: "20" } } }, "role-position", "hermes");
    const version = await service.configureReserve({ goalMinor: "40", essentialCategoryIds: [], version: null }, "role-goal", "manual");
    const result = await service.monthlySummary("2026-01-01", "2026-01-31");
    assert.equal(result.investments?.reserve.settings.version, version);
    assert.equal(result.investments?.reserve.progressBasisPoints, "5000");
    assert.equal(result.investments?.portfolio.strategic.amountMinor, "50");
    assert.deepEqual(result.investments?.portfolio.reserve.byCategory, { fixed_income: "20" });
    assert.equal((await service.investmentPositionHistory(broker))[0]?.id, positionId);
    await assert.rejects(app.pool.query("UPDATE investment_positions SET cash_minor = 1"), { code: "42501" });
    await assert.rejects(app.pool.query("DELETE FROM investment_positions"), { code: "42501" });

    const assetId = await service.createInvestmentAsset({ name: "Empresa", type: "ON", category: "stocks" }, "asset", "manual");
    const accountId = await service.createAccount({ name: "Lotes", type: "investment", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId }, "lots-account");
    const command = { accountId, version: 0, on: "2026-01-05", reference: "Extrato" };
    await service.createTransfer({ ...meta, fromAccountId: checking, toAccountId: broker, amountMinor: "50" }, "legacy-transfer");
    const basePositionId = await service.recordInvestmentPosition({ accountId: broker, referenceOn: command.on, replacesId: positionId,
      cashMinor: "0", byCategory: { stocks: "50", fixed_income: "0", crypto: "0", real_estate_funds: "0" },
      purpose: { reserveByCategory: { fixed_income: "20" } } }, "legacy-position", "manual");
    const opening = { ...command, accountId: broker, action: { kind: "opening" as const, assetId, basePositionId,
      contractedOn: command.on, amountMinor: "50", valueMinor: "50", reconcileDebitMinor: "50", feeMinor: "0",
      quantity: "1", purpose: "strategic" as const, liquidity: "D+2", immediate: false } };
    const openingId = await service.recordLot(opening, "legacy-opening", "manual");
    assert.equal(await service.recordLot(opening, "legacy-opening", "manual"), openingId);
    assert.equal(await service.accountBalance(broker), 0n);
    assert.equal((await service.investmentLots(broker)).history[0].effect.cashMinor, "-50");
    assert.equal((await service.investmentPositionHistory(broker))[0].locked, true);
    const lotId = await service.recordLot({ ...command, action: { kind: "buy", bankId: checking, contractedOn: command.on,
      assetId, amountMinor: "99", feeMinor: "1", quantity: "1", purpose: "strategic", liquidity: "D+2", immediate: false } }, "lots-buy", "hermes");
    const outcomes = await Promise.allSettled(["first", "second"].map(key => service.recordLot({ ...command, version: 1, action: {
      kind: "exit", reason: "sale", tradedOn: command.on, grossMinor: "120", feeMinor: "0", taxMinor: "0",
      lots: [{ lotId, quantity: "1", grossMinor: "120" }],
    } }, key, "manual")));
    assert.equal(outcomes.filter(row => row.status === "fulfilled").length, 1);
    assert.equal((await service.investmentLots(accountId)).lots[0].realizedMinor, "20");
    assert.equal(await service.accountBalance(accountId), 120n);
    const pluggy = createPluggyRepository(app.db, scope);
    const ownerId = session!.userId;
    const storedSettings = {
      clientId: randomUUID(), encryptedSecret: `1.${"a".repeat(16)}.${"b".repeat(22)}.YQ`,
      reconciliationEnabled: true, fromOn: "2026-01-01",
    };
    const initialSettings = await pluggy.saveSettings(ownerId, null, storedSettings);
    assert.equal(initialSettings?.revision, 1);
    assert.equal(await pluggy.saveSettings(ownerId, null, storedSettings), null);
    assert.equal(await pluggy.getSettings(randomUUID()), null);
    const pluggyConnection = (await pluggy.addConnection(ownerId, 1, { itemId: randomUUID(), name: "Synthetic institution" }))!;
    const link = { connectionId: pluggyConnection.id, externalAccountId: randomUUID(), accountId: checking };
    const secondLink = { ...link, externalAccountId: randomUUID(), accountId: savings };
    assert.equal(await pluggy.saveAccountLinks(ownerId, 2, [link, secondLink]), true);
    assert.equal((await pluggy.listAccountLinks(ownerId)).length, 2);
    assert.equal(await pluggy.saveAccountLinks(ownerId, 2, [link]), false);
    assert.equal(await pluggy.saveAccountLinks(ownerId, 3, [link, secondLink]), true);
    assert.equal((await pluggy.getSettings(ownerId))?.revision, 3);
    const run = await pluggy.startRun(ownerId, 3, randomUUID(), "2026-01-05");
    assert.equal(run.status, "claimed");
    if (run.status !== "claimed") throw new Error("Pluggy run not claimed");
    assert.equal((await pluggy.startRun(ownerId, 3, randomUUID(), "2026-01-05")).status, "existing");
    const lease = (await pluggy.claimConnection(ownerId, pluggyConnection.id, 3))!;
    assert.ok(lease);
    assert.equal(await pluggy.claimConnection(ownerId, pluggyConnection.id, 3), null);
    const observedAt = new Date();
    const observation = {
      externalTransactionId: randomUUID(), bookedOn: "2026-01-04", occurredOn: "2026-01-04", observedAt,
      amountMinor: -125n, description: "Synthetic expense", kind: "expense", status: "posted",
      state: "missing_local", candidates: [], fingerprint: "a".repeat(64),
    } as const;
    assert.equal(await pluggy.saveAccountSync(ownerId, 3, randomUUID(), link, [{ ...observation, candidates: [] }], observedAt), false);
    assert.equal((await pluggy.listAccountLinks(ownerId)).find(row => row.externalAccountId === link.externalAccountId)?.checkpointAt, null);
    for (let i = 0; i < 2; i++) {
      assert.equal(await pluggy.saveAccountSync(ownerId, 3, lease, link, [{ ...observation, candidates: [] }], observedAt), true);
    }
    const [candidate] = await pluggy.listObservations(ownerId);
    assert.equal(candidate?.version, 1);
    assert.equal(await pluggy.countPendingObservations(ownerId), 1);
    assert.equal((await pluggy.listAccountLinks(ownerId)).find(row => row.externalAccountId === link.externalAccountId)?.checkpointAt?.toISOString(), observedAt.toISOString());
    const proposal = await pluggy.saveProposal(ownerId, candidate!.id, 1, "Synthetic context");
    assert.equal(proposal?.version, 2);
    assert.equal(await pluggy.saveProposal(ownerId, candidate!.id, 1, "Stale context"), null);
    const preview = await pluggy.createPreview(ownerId, {
      observationId: candidate!.id, observationVersion: 2, action: "create", payload: { operation: "expense" }, payloadHash: "c".repeat(64),
    });
    assert.ok(preview);
    const normalizedExpense = { ...meta, source: "import" as const, accountId: checking, amountMinor: "125", paymentMethod: "debit" as const, allocations: [{ categoryId: category, amountMinor: "125" }] };
    const beforePluggyCommit = await service.accountBalance(checking);
    await assert.rejects(pluggy.commitPreview(ownerId, preview.id, async (_preview, _observation, finance) => {
      const ledger = new FinanceService({ transaction: work => work(finance) });
      await ledger.createExpense(normalizedExpense, "pluggy-preview-integration");
      throw new Error("rollback candidate");
    }), /rollback candidate/);
    assert.equal(await service.accountBalance(checking), beforePluggyCommit);
    const confirm = () => pluggy.commitPreview(ownerId, preview.id, async (_preview, _observation, finance) => {
      const ledger = new FinanceService({ transaction: work => work(finance) });
      const created = await ledger.createExpense(normalizedExpense, "pluggy-preview-integration");
      return { value: created, transactionId: created.value.id };
    });
    const confirmations = (await Promise.allSettled([confirm(), confirm()])).map(result => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    assert.deepEqual(confirmations.map(result => result.status).sort(), ["applied", "replayed"]);
    const decision = confirmations.find(result => result.status === "applied");
    assert.equal(await service.accountBalance(checking), beforePluggyCommit - 125n);
    assert.equal((await pluggy.commitPreview(ownerId, preview.id, () => { throw new Error("duplicate"); })).status, "replayed");
    if (!decision?.transactionId) throw new Error("Pluggy decision not applied");
    const guard = createPluggyManualGuard(app.db, scope);
    const repeated = { accountId: checking, kind: "expense", amountMinor: -125n, occurredOn: "2026-01-05" } as const;
    const duplicate = await guard(repeated, () => false, () => { throw new Error("unexpected write"); });
    assert.equal(duplicate.type, "duplicate");
    if (duplicate.type !== "duplicate") throw new Error("Pluggy duplicate missing");
    assert.equal(duplicate.evidence.matches[0]?.transactionId, decision.transactionId);
    assert.deepEqual(await guard({ ...repeated, idempotencyKey: "new-guard-test" }, () => true, async () => "confirmed"), { type: "completed", value: "confirmed" });
    assert.deepEqual(await guard({ ...repeated, amountMinor: -126n }, () => false, async () => "distinct"), { type: "completed", value: "distinct" });
    const matching = [{
      transactionId: decision.transactionId, occurredOn: "2026-01-05", amountMinor: "-125",
      description: "Synthetic expense", score: 65, reasons: ["Valor exato"],
    }];
    assert.equal(await pluggy.saveAccountSync(ownerId, 3, lease, link, [{
      ...observation, state: "possible_duplicate", candidates: matching,
    }], observedAt), true);
    assert.deepEqual(await pluggy.listObservations(ownerId), []);
    assert.equal(await pluggy.countPendingObservations(ownerId), 0);
    assert.equal((await pluggy.listAccountObservationsForSync(ownerId, link.connectionId, link.externalAccountId))[0]?.state, "resolved");
    assert.equal(await pluggy.saveAccountSync(ownerId, 3, lease, link, [{
      ...observation, fingerprint: "b".repeat(64), state: "possible_duplicate", candidates: matching,
    }], observedAt), true);
    const [reopened] = await pluggy.listObservations(ownerId);
    assert.equal(reopened?.version, 4);
    assert.equal(reopened?.linkedTransactionId, decision.transactionId);
    assert.equal(await pluggy.saveAccountSync(ownerId, 3, lease, link, [{
      ...observation, fingerprint: "b".repeat(64), state: "missing_local", candidates: [],
    }], observedAt), true);
    assert.equal((await pluggy.getObservation(ownerId, candidate!.id))?.version, 5);
    assert.equal(await pluggy.countPendingObservations(ownerId), 1);
    await pluggy.releaseConnection(ownerId, pluggyConnection.id, lease);
    assert.equal((await pluggy.finishRun(ownerId, run.run.requestId, run.run.leaseToken, { status: "succeeded", retrieved: 1, pending: 1 }))?.status, "succeeded");
    const beforeLinks = await pluggy.listAccountLinks(ownerId);
    assert.equal(await pluggy.saveAccountLinks(ownerId, 3, [
      { ...link, accountId: savings }, { ...secondLink, accountId: savings },
    ]), false);
    assert.deepEqual(await pluggy.listAccountLinks(ownerId), beforeLinks);
    assert.equal(await pluggy.saveAccountLinks(ownerId, 3, [
      { ...link, accountId: savings }, { ...secondLink, accountId: checking },
    ]), true);
    const afterLinks = await pluggy.listAccountLinks(ownerId);
    assert.equal(afterLinks.find(row => row.externalAccountId === link.externalAccountId)?.accountId, savings);
    assert.equal(afterLinks.find(row => row.externalAccountId === secondLink.externalAccountId)?.accountId, checking);
    assert.ok(afterLinks.every(row => row.checkpointAt === null));
    assert.equal(await pluggy.saveAccountLinks(ownerId, 4, [{ ...secondLink, accountId: null }]), true);
    assert.equal((await pluggy.listAccountLinks(ownerId)).length, 1);

    await service.createCategory({ name: "Child", type: "expense", parentId: category }, "role-category-child");
    const activeLogin = await auth.login("owner", "a long test password");
    assert.equal(activeLogin.status, "authenticated");
    if (activeLogin.status !== "authenticated") throw new Error("login failed");
    const reset = createDatabase(connection("marvin_migrator", migrationPassword));
    try {
      const readPreserved = async () => (await migrator.query(`SELECT
        (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.categories c) AS categories,
        (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS migrations`)).rows[0];
      const before = await readPreserved();
      assert.equal(await wipeFinancialData(reset.db, async () => false), false);
      assert.equal(await service.accountBalance(card), -5500n);
      await assert.rejects(wipeFinancialData(app.db, async () => true), /marvin_migrator/);
      assert.equal(await wipeFinancialData(reset.db, async target => target.database === database), true);
      assert.deepEqual(await service.listAccounts(), []);
      assert.equal((await reset.pool.query("SELECT id FROM investment_positions")).rowCount, 0);
      assert.equal((await pluggy.getSettings(ownerId))?.encryptedSecret, storedSettings.encryptedSecret);
      assert.equal((await pluggy.listConnections(ownerId))[0]?.id, pluggyConnection.id);
      assert.deepEqual(await pluggy.listAccountLinks(ownerId), []);
      assert.equal(await pluggy.lastRun(ownerId), null);
      assert.deepEqual(await service.transactionHistory("2026-01-01", "2026-01-31"), []);
      assert.equal((await auth.readSession(activeLogin.token))?.username, "owner");
      assert.deepEqual(await readPreserved(), before);
      await service.createAccount({ name: "Checking", type: "checking", currency: "BRL", openingBalanceMinor: 0n, openingDate: "2026-01-01", institutionId: null }, "role-checking");
      assert.equal((await service.listAccounts()).length, 1);
    } finally {
      await reset.pool.end();
    }
  } finally {
    await app?.pool.end(); await migrator.end(); await operator.end();
    await admin.query(`DROP DATABASE ${escapeIdentifier(database)}`);
    // Roles are cluster-global. This test uses only the disposable test cluster.
    await admin.query("DROP ROLE IF EXISTS marvin_app, marvin_migrator");
    await admin.end();
    await rm(temporary, { recursive: true, force: true });
  }
});


test("legacy ownership adoption is explicit, atomic and preserves financial rows", { skip: !adminUrl }, async () => {
  const admin = new Pool({ connectionString: adminUrl });
  const database = `legacy_roles_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl!); url.pathname = `/${database}`;
  await admin.query(`CREATE DATABASE ${escapeIdentifier(database)}`);
  const legacy = new Pool({ connectionString: url.href });
  let created = false;
  try {
    const folder = new URL("../migrations/", import.meta.url);
    for (const name of (await readdir(folder)).filter(name => name.endsWith(".sql")).sort()) {
      for (const query of (await readFile(new URL(name, folder), "utf8")).split("--> statement-breakpoint").filter(part => part.trim())) await legacy.query(query);
    }
    await legacy.query("CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)");
    const id = randomUUID();
    await legacy.query("INSERT INTO institutions(id, name, space_id) SELECT $1, 'Existing institution', id FROM financial_spaces", [id]);
    const passwords = { appPassword: "a".repeat(64), migrationPassword: "b".repeat(64) };
    await assert.rejects(provisionDatabaseRoles(legacy, passwords), /adopt-existing/);
    assert.equal((await legacy.query("SELECT 1 FROM pg_roles WHERE rolname IN ('marvin_app', 'marvin_migrator')")).rowCount, 0);
    await provisionDatabaseRoles(legacy, { ...passwords, adoptExisting: true });
    created = true;
    assert.equal((await legacy.query("SELECT name FROM institutions WHERE id = $1", [id])).rows[0].name, "Existing institution");
    assert.equal((await legacy.query("SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'institutions'")).rows[0].tableowner, "marvin_migrator");
    await legacy.query("GRANT marvin_migrator TO marvin_app");
    await assert.rejects(provisionDatabaseRoles(legacy, { ...passwords, rotatePasswords: true }), /incompatíveis/);
    await legacy.query("REVOKE marvin_migrator FROM marvin_app");
  } finally {
    await legacy.end();
    await admin.query(`DROP DATABASE ${escapeIdentifier(database)} WITH (FORCE)`);
    if (created) await admin.query("DROP ROLE marvin_app, marvin_migrator");
    await admin.end();
  }
});
