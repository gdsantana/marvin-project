import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { Pool, escapeIdentifier } from "pg";
import { FinanceService } from "@finance/domain";
import { sql } from "drizzle-orm";
import { countUnmanagedSpaces, createAuthRepository, provisionOwner, provisionParticipant, transferSpaces } from "./auth.js";
import { bootstrapCategories } from "./bootstrap-categories.js";
import { createDatabase } from "./client.js";
import { provisionDatabaseRoles } from "./database-roles.js";
import { migrateDatabase } from "./migrate-database.js";
import { createPluggyManualGuard } from "./pluggy-manual.js";
import { createPluggyRepository } from "./pluggy.js";
import { createFinanceRepository } from "./repositories.js";
import { runInFinanceSpace, type FinanceScope } from "./scope.js";
import { createSpaceRepository } from "./spaces.js";

const adminUrl = process.env.DATABASE_URL_TEST;
const password = "a long test password";

/** A disposable database with the real runtime and migration roles. */
async function isolatedDatabase(t: TestContext) {
  const admin = new Pool({ connectionString: adminUrl });
  const database = `spaces_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${escapeIdentifier(database)}`);
  const url = new URL(adminUrl!); url.pathname = `/${database}`;
  const connection = (username: string, secret: string) => Object.assign(new URL(url), { username, password: secret }).href;
  const appPassword = "a".repeat(64), migrationPassword = "b".repeat(64);
  const operator = new Pool({ connectionString: url.href });
  await provisionDatabaseRoles(operator, { appPassword, migrationPassword });
  await operator.end();
  const app = createDatabase(connection("marvin_app", appPassword));
  const migrator = createDatabase(connection("marvin_migrator", migrationPassword));
  t.after(async () => {
    await app.pool.end(); await migrator.pool.end();
    // PostgreSQL waits for closing connections here. WITH (FORCE) would kill them and crash their pool.
    await admin.query(`DROP DATABASE ${escapeIdentifier(database)}`);
    await admin.query("DROP ROLE marvin_app, marvin_migrator");
    await admin.end();
  });
  return { app, migrator, migrationUrl: connection("marvin_migrator", migrationPassword), adminUrl: url.href };
}

async function person(app: ReturnType<typeof createDatabase>, username: string) {
  const auth = createAuthRepository(app.db);
  const login = await auth.login(username, password);
  if (login.status !== "authenticated") throw new Error("login failed");
  const { userId } = (await auth.readSession(login.token))!;
  const { spaceId } = (await createSpaceRepository(app.db).access(userId))!;
  const inSpace = (target: string) => {
    const scope: FinanceScope = { spaceId: target, actor: { userId } };
    return { scope, finance: new FinanceService(createFinanceRepository(app.db, scope)), pluggy: createPluggyRepository(app.db, scope), guard: createPluggyManualGuard(app.db, scope) };
  };
  return { userId, spaceId, inSpace, ...inSpace(spaceId) };
}

const account = { name: "Conta", type: "checking" as const, currency: "BRL" as const, openingBalanceMinor: 1000n, openingDate: "2026-01-01", institutionId: null };
const income = { occurredOn: "2026-01-05", description: "Salário", source: "manual" as const, reviewStatus: "confirmed" as const, categoryId: null };

test("spaces isolate known identifiers, share by role and revoke access", { skip: !adminUrl }, async t => {
  const { app, migrator, migrationUrl, adminUrl: superuserUrl } = await isolatedDatabase(t);
  await migrateDatabase(migrationUrl);
  await provisionOwner(migrator.db, "ana", password);
  await provisionParticipant(migrator.db, "bruno", password);
  await provisionParticipant(migrator.db, "carla", password);
  assert.equal(await bootstrapCategories(migrator.db), 13, "only the migrated space still misses its base categories");
  const ana = await person(app, "ana"), bruno = await person(app, "bruno"), carla = await person(app, "carla");
  assert.equal(new Set([ana.spaceId, bruno.spaceId, carla.spaceId]).size, 3);
  assert.equal((await bruno.finance.listCategories()).length, 14);

  // The same key is a different operation in each space.
  const accountId = await ana.finance.createAccount(account, "same-key");
  const otherAccountId = await bruno.finance.createAccount({ ...account, openingBalanceMinor: 7n }, "same-key");
  assert.notEqual(accountId, otherAccountId);
  const recorded = await ana.finance.createIncome({ ...income, accountId, amountMinor: "500" }, "income");
  assert.equal((await ana.finance.createIncome({ ...income, accountId, amountMinor: "500" }, "income")).replayed, true);

  // Knowing an identifier gives nothing, in reads, reports or writes.
  assert.deepEqual((await bruno.finance.listAccounts()).map(row => row.id), [otherAccountId]);
  assert.deepEqual(await bruno.finance.transactionHistory("2026-01-01", "2026-12-31"), []);
  assert.equal((await bruno.finance.monthlySummary("2026-01-01", "2026-01-31")).balancesByCurrency.BRL, "7");
  await assert.rejects(bruno.finance.accountBalance(accountId), { code: "NOT_FOUND" });
  await assert.rejects(bruno.finance.createIncome({ ...income, accountId, amountMinor: "1" }, "stolen"));
  await assert.rejects(bruno.finance.correctOpeningBalance({ accountId, expectedOpeningBalanceMinor: "1000", openingBalanceMinor: "0", reason: "Outro espaço" }, "stolen-opening"));
  await assert.rejects(bruno.finance.createRefund({ ...income, originalTransactionId: recorded.value.id, accountId: otherAccountId, amountMinor: "1" }, "stolen-refund"));
  const foreignCategory = (await ana.finance.listCategories())[0]!;
  await assert.rejects(bruno.finance.createCategory({ name: "Filha", type: foreignCategory.type, parentId: foreignCategory.id }, "stolen-category"));

  // The database refuses the same things without help from the repositories.
  assert.equal((await app.pool.query("SELECT id FROM accounts")).rowCount, 0);
  await assert.rejects(app.pool.query("INSERT INTO institutions (name) VALUES ('Sem espaço')"));
  const raw = await app.pool.connect();
  try {
    await raw.query("BEGIN"); await raw.query("SELECT set_config('app.space_id', $1, true)", [bruno.spaceId]);
    assert.equal((await raw.query("SELECT id FROM accounts WHERE id = $1", [accountId])).rowCount, 0);
    await assert.rejects(raw.query("INSERT INTO institutions (name, space_id) VALUES ('Outro', $1)", [ana.spaceId]), { code: "42501" });
    await raw.query("ROLLBACK");
    for (const query of [
      `INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ('${recorded.value.id}', '${otherAccountId}', 1)`,
      `INSERT INTO credit_card_settings (account_id, closing_day, due_day, billing_timezone, reporting_account_id) VALUES ('${otherAccountId}', 1, 2, 'America/Sao_Paulo', '${accountId}')`,
    ]) {
      await raw.query("BEGIN"); await raw.query("SELECT set_config('app.space_id', $1, true)", [bruno.spaceId]);
      await assert.rejects(raw.query(query));
      await raw.query("ROLLBACK");
    }
  } finally { raw.release(); }
  const unprotected = await migrator.pool.query(`SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'space_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`);
  assert.deepEqual(unprotected.rows.map(row => row.relname), ["space_invitations", "space_members"]);
  const spaceless = await migrator.pool.query(`SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'space_id' AND NOT a.attisdropped) ORDER BY 1`);
  assert.deepEqual(spaceless.rows.map(row => row.relname), ["auth_login_attempts", "auth_sessions", "auth_users", "financial_spaces"], "a new table needs space_id and row security, unless it holds no finances");
  const superuser = createDatabase(superuserUrl);
  try { await assert.rejects(new FinanceService(createFinanceRepository(superuser.db, ana.scope)).listAccounts(), /marvin_app/); }
  finally { await superuser.pool.end(); }

  // Sharing: invitations are personal, single use, and reveal nothing about usernames.
  const spaces = createSpaceRepository(app.db);
  await assert.rejects(bruno.inSpace(ana.spaceId).finance.listAccounts(), { code: "SPACE_FORBIDDEN" });
  await assert.rejects(bruno.inSpace(randomUUID()).finance.listAccounts(), { code: "SPACE_FORBIDDEN" });
  await assert.rejects(spaces.invite(bruno.userId, ana.spaceId, "bruno", "editor"), { code: "SPACE_FORBIDDEN" });
  await assert.rejects(spaces.participants(bruno.userId, ana.spaceId), { code: "SPACE_FORBIDDEN" });
  await spaces.invite(ana.userId, ana.spaceId, "ninguem", "viewer");
  const invitation = await spaces.invite(ana.userId, ana.spaceId, "bruno", "viewer");
  await assert.rejects(spaces.answerInvitation(carla.userId, invitation, true), { code: "NOT_FOUND" });
  assert.deepEqual((await spaces.overview(bruno.userId)).invitations.map(row => [row.id, row.invitedBy, row.role]), [[invitation, "ana", "viewer"]]);
  assert.equal(await spaces.answerInvitation(bruno.userId, invitation, true), ana.spaceId);
  await assert.rejects(spaces.answerInvitation(bruno.userId, invitation, true), { code: "NOT_FOUND" });
  await assert.rejects(spaces.invite(ana.userId, ana.spaceId, "bruno", "editor"), { code: "CONFLICT" });

  // A viewer reads the same finances and cannot write them.
  const shared = bruno.inSpace(ana.spaceId);
  assert.equal(await shared.finance.accountBalance(accountId), 1500n);
  assert.equal((await shared.finance.monthlySummary("2026-01-01", "2026-01-31")).incomeMinorByCurrency.BRL, "500");
  await assert.rejects(shared.finance.createIncome({ ...income, accountId, amountMinor: "1" }, "viewer"), { code: "SPACE_READ_ONLY" });
  await assert.rejects(shared.finance.createInstitution({ name: "Banco" }, "viewer-bank"), { code: "SPACE_READ_ONLY" });
  await assert.rejects(shared.pluggy.saveSettings(bruno.userId, null, { clientId: randomUUID(), encryptedSecret: "x", reconciliationEnabled: false, fromOn: null }), { code: "SPACE_READ_ONLY" });
  await assert.rejects(spaces.changeRole(bruno.userId, ana.spaceId, bruno.userId, "editor"), { code: "SPACE_FORBIDDEN" });
  await spaces.changeRole(ana.userId, ana.spaceId, bruno.userId, "editor");
  await shared.finance.createIncome({ ...income, accountId, amountMinor: "100" }, "editor");
  assert.equal(await ana.finance.accountBalance(accountId), 1600n);
  assert.equal(await bruno.finance.accountBalance(otherAccountId), 7n);
  assert.deepEqual((await spaces.participants(bruno.userId, ana.spaceId)).invitations, [], "only the administrator sees pending invitations");
  assert.deepEqual((await spaces.overview(bruno.userId)).spaces.map(row => [row.id, row.role, row.isDefault, row.memberCount, row.owner]), [[bruno.spaceId, "owner", true, 1, "bruno"], [ana.spaceId, "editor", false, 2, "ana"]]);

  // Pluggy credentials stay with each person; a shared account follows only one of them.
  const settings = { clientId: randomUUID(), encryptedSecret: `1.${"a".repeat(16)}.${"b".repeat(22)}.YQ`, reconciliationEnabled: true, fromOn: "2026-01-01" };
  const itemId = randomUUID();
  const follow = async (pluggy: typeof ana.pluggy, userId: string, target: string) => {
    await pluggy.saveSettings(userId, null, settings);
    const connection = (await pluggy.addConnection(userId, 1, { itemId, name: "Banco" }))!;
    return pluggy.saveAccountLinks(userId, 2, [{ connectionId: connection.id, externalAccountId: randomUUID(), accountId: target }]);
  };
  assert.equal(await follow(shared.pluggy, bruno.userId, accountId), true);
  assert.equal(await follow(ana.pluggy, ana.userId, accountId), false);
  assert.equal(await follow(bruno.pluggy, bruno.userId, otherAccountId), true, "the same bank connection may exist in another space");
  assert.equal((await ana.pluggy.getSettings(ana.userId))?.revision, 2);
  assert.equal((await carla.pluggy.getSettings(bruno.userId)), null);
  await migrator.pool.query(`INSERT INTO pluggy_observations (space_id, user_id, connection_id, external_account_id, external_transaction_id, account_id, booked_on, occurred_on, observed_at,
      amount_minor, description, kind, status, state, candidates, fingerprint, linked_transaction_id)
    SELECT space_id, user_id, connection_id, external_account_id, gen_random_uuid(), account_id, '2026-01-05', '2026-01-05', now(), 500, 'Salário', 'income', 'posted', 'resolved', '[]', repeat('a', 64), $1
    FROM pluggy_account_links WHERE space_id = $2`, [recorded.value.id, ana.spaceId]);
  assert.deepEqual(await ana.pluggy.listObservations(ana.userId), [], "statement data stays with whoever connected the bank");
  const guarded = await ana.guard({ accountId, kind: "income", amountMinor: 500n, occurredOn: "2026-01-05" }, () => false, () => { throw new Error("unexpected write"); });
  assert.equal(guarded.type, "duplicate", "a participant's link protects the shared account");
  await spaces.changeRole(ana.userId, ana.spaceId, bruno.userId, "viewer");
  assert.deepEqual(await shared.pluggy.listAccountLinks(bruno.userId), [], "a viewer no longer holds the shared account");
  assert.equal((await shared.pluggy.getSettings(bruno.userId))?.reconciliationEnabled, false);
  // Two participants claiming one account at once: one wins and the other gets a normal conflict.
  await spaces.changeRole(ana.userId, ana.spaceId, bruno.userId, "editor");
  const claims = await Promise.all([[ana, ana.pluggy], [bruno, shared.pluggy]].map(async pair => {
    const [someone, pluggy] = pair as [typeof ana, typeof ana.pluggy];
    const [connection] = await pluggy.listConnections(someone.userId);
    const { revision } = (await pluggy.getSettings(someone.userId))!;
    return pluggy.saveAccountLinks(someone.userId, revision, [{ connectionId: connection!.id, externalAccountId: randomUUID(), accountId }]);
  }));
  assert.deepEqual(claims.sort(), [false, true]);

  // Removal revokes at once, including Pluggy work, and keeps the shared history.
  await assert.rejects(spaces.removeMember(bruno.userId, ana.spaceId, ana.userId), { code: "SPACE_FORBIDDEN" });
  await assert.rejects(spaces.removeMember(ana.userId, ana.spaceId, ana.userId), { code: "CONFLICT" });
  await spaces.removeMember(ana.userId, ana.spaceId, bruno.userId);
  await assert.rejects(shared.finance.listAccounts(), { code: "SPACE_FORBIDDEN" });
  await assert.rejects(shared.pluggy.getSettings(bruno.userId), { code: "SPACE_FORBIDDEN" });
  assert.equal(await spaces.access(bruno.userId, ana.spaceId), null);
  assert.equal(await ana.finance.accountBalance(accountId), 1600n);
  const links = await migrator.pool.query("SELECT space_id FROM pluggy_account_links WHERE user_id = $1", [bruno.userId]);
  assert.deepEqual(links.rows.map(row => row.space_id), [bruno.spaceId]);
  const again = await spaces.invite(ana.userId, ana.spaceId, "bruno", "viewer");
  await migrator.pool.query("UPDATE space_invitations SET expires_at = now() WHERE id = $1", [again]);
  await assert.rejects(spaces.answerInvitation(bruno.userId, again, true), { code: "NOT_FOUND" });

  // Leaving is allowed; a deactivated account loses every space; system work stays inside one space.
  const leaving = await spaces.invite(ana.userId, ana.spaceId, "carla", "editor");
  await spaces.answerInvitation(carla.userId, leaving, true);
  await spaces.removeMember(carla.userId, ana.spaceId, carla.userId);
  assert.equal(await follow(carla.pluggy, carla.userId, await carla.finance.createAccount(account, "carla-account")), true);
  await provisionParticipant(migrator.db, "carla", null, "deactivate");
  assert.equal((await migrator.pool.query("SELECT 1 FROM pluggy_account_links WHERE user_id = $1", [carla.userId])).rowCount, 0);
  await assert.rejects(carla.finance.listAccounts(), { code: "SPACE_FORBIDDEN" });
  const system = new FinanceService(createFinanceRepository(app.db, { spaceId: bruno.spaceId, actor: "system" }));
  assert.deepEqual((await system.listAccounts()).map(row => row.id), [otherAccountId]);
  assert.deepEqual(await spaces.serviceAccess(), { userId: ana.userId, spaceId: ana.spaceId, role: "owner" });
  assert.equal(await spaces.serviceAccess(bruno.spaceId), null);

  const created = await spaces.create(ana.userId, "Casa");
  assert.equal((await ana.inSpace(created).finance.listCategories()).length, 14);
  assert.deepEqual(await ana.inSpace(created).finance.listAccounts(), []);
  assert.equal((await spaces.access(ana.userId))?.spaceId, ana.spaceId, "a new space never replaces the default");
  await spaces.rename(ana.userId, created, "Casa nova");
  assert.equal((await spaces.allIds()).length, 4);
});

test("access changes and failures leave nothing running in the wrong space", { skip: !adminUrl }, async t => {
  const { app, migrator, migrationUrl } = await isolatedDatabase(t);
  await migrateDatabase(migrationUrl);
  await provisionOwner(migrator.db, "ana", password);
  for (const username of ["bruno", "carla"]) await provisionParticipant(migrator.db, username, password);
  const ana = await person(app, "ana"), bruno = await person(app, "bruno"), carla = await person(app, "carla");
  const spaces = createSpaceRepository(app.db);
  const join = async (who: typeof ana, role: "editor" | "viewer" = "editor") => spaces.answerInvitation(who.userId, await spaces.invite(ana.userId, ana.spaceId, who === bruno ? "bruno" : "carla", role), true);
  const waiting = async () => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if ((await migrator.pool.query("SELECT 1 FROM pg_locks WHERE NOT granted")).rowCount) return true;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return false;
  };

  // Without a requested space, reads use the person's own one, and the service stands for the installation owner.
  const own = (actor: { userId: string } | "service") => runInFinanceSpace(app.db, { spaceId: null, actor }, async tx => (await tx.execute<{ id: string }>(sql`SELECT current_setting('app.space_id') AS id`)).rows[0]!.id);
  assert.deepEqual([await own({ userId: bruno.userId }), await own("service")], [bruno.spaceId, ana.spaceId]);
  await assert.rejects(runInFinanceSpace(app.db, { spaceId: bruno.spaceId, actor: "service" }, async () => {}), { code: "SPACE_FORBIDDEN" });

  // An invitation left over from a race does not outlive the removal.
  await join(bruno);
  await migrator.pool.query("INSERT INTO space_invitations (space_id, username, role, invited_by, expires_at) VALUES ($1, 'bruno', 'editor', $2, now() + interval '1 day')", [ana.spaceId, ana.userId]);
  const [left] = (await spaces.overview(bruno.userId)).invitations;
  await spaces.removeMember(ana.userId, ana.spaceId, bruno.userId);
  await assert.rejects(spaces.answerInvitation(bruno.userId, left!.id, true), { code: "NOT_FOUND" });

  // Removing, or limiting to reading, waits for a write that already started. The next one is refused.
  await join(bruno);
  const shared = bruno.inSpace(ana.spaceId);
  for (const revoke of [() => spaces.changeRole(ana.userId, ana.spaceId, bruno.userId, "viewer"), () => spaces.removeMember(ana.userId, ana.spaceId, bruno.userId)]) {
    await spaces.changeRole(ana.userId, ana.spaceId, bruno.userId, "editor");
    const order: string[] = [];
    let release = () => {}, started = () => {};
    const entered = new Promise<void>(resolve => { started = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
    const write = runInFinanceSpace(app.db, shared.scope, async tx => {
      started();
      await held;
      await tx.execute(sql`INSERT INTO institutions (name) VALUES (${`Banco ${randomUUID()}`})`);
    }).then(() => order.push("write"));
    await entered;
    const revoked = revoke().then(() => order.push("revoked"));
    assert.equal(await waiting(), true);
    release();
    await Promise.all([write, revoked]);
    assert.deepEqual(order, ["write", "revoked"]);
    await assert.rejects(shared.finance.createInstitution({ name: "Depois" }, randomUUID()));
  }

  // Parallel work that outlives a failed transaction must not reach the next user of the connection.
  const single = createDatabase(migrationUrl, { max: 1 });
  try {
    let late: Promise<unknown> | undefined;
    await assert.rejects(runInFinanceSpace(single.db, { spaceId: ana.spaceId, actor: "maintenance" }, tx => Promise.all([
      Promise.reject(new Error("first branch failed")),
      late = new Promise(resolve => setTimeout(resolve, 30)).then(() => tx.execute(sql`INSERT INTO institutions (name) VALUES ('Tardio')`)),
    ])), /first branch failed/);
    await runInFinanceSpace(single.db, { spaceId: bruno.spaceId, actor: "maintenance" }, () => assert.rejects(late!, (error: Error) => /já terminou/.test(String(error.cause))));
    assert.equal((await migrator.pool.query("SELECT 1 FROM institutions WHERE name = 'Tardio'")).rowCount, 0);
  } finally { await single.pool.end(); }

  // Simultaneous writes on an almost empty database collide often, and still all succeed.
  const accountId = await bruno.finance.createAccount(account, "busy");
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < 120) await bruno.finance.createIncome({ ...income, accountId, amountMinor: "1" }, `busy-${next++}`); }));
  assert.equal((await bruno.finance.transactionHistory("2026-01-01", "2026-12-31")).length, 120);

  // Everyone who may write is collected by the daily run; readers and deactivated people are not.
  await join(bruno); await join(carla, "viewer");
  const writers = async () => (await spaces.writers()).map(row => `${row.userId}:${row.spaceId}`).sort();
  const writes = (who: typeof ana, spaceId = who.spaceId) => `${who.userId}:${spaceId}`;
  assert.deepEqual(await writers(), [writes(ana), writes(bruno), writes(bruno, ana.spaceId), writes(carla)].sort());

  // The operator hands over a space whose administrator no longer signs in.
  const invitation = await spaces.invite(bruno.userId, bruno.spaceId, "carla", "viewer");
  await assert.rejects(transferSpaces(migrator.db, "bruno", "carla"), /não participa/);
  await spaces.answerInvitation(carla.userId, invitation, true);
  await assert.rejects(transferSpaces(migrator.db, "ana", "bruno"), /proprietária/);
  assert.equal(await countUnmanagedSpaces(migrator.db, "bruno"), 0);
  await provisionParticipant(migrator.db, "bruno", null, "deactivate");
  assert.deepEqual(await writers(), [writes(ana), writes(carla)].sort());
  assert.equal(await countUnmanagedSpaces(migrator.db, "bruno"), 1);
  await assert.rejects(transferSpaces(migrator.db, "carla", "bruno"), /ativa/);
  assert.equal(await transferSpaces(migrator.db, "bruno", "carla"), 1);
  assert.equal(await countUnmanagedSpaces(migrator.db, "bruno"), 0);
  assert.deepEqual((await spaces.participants(carla.userId, bruno.spaceId)).members.map(row => [row.username, row.role]), [["carla", "owner"], ["bruno", "editor"]]);
  assert.equal((await spaces.access(carla.userId))?.spaceId, carla.spaceId, "the received space does not replace the person's own one");
  await provisionParticipant(migrator.db, "bruno", password, "reactivate");
  const landed = (await spaces.access(bruno.userId))!;
  assert.deepEqual([landed.role, landed.spaceId === bruno.spaceId], ["owner", false]);
  assert.equal(await transferSpaces(migrator.db, "carla", "bruno"), 1);
  assert.equal((await spaces.access(bruno.userId))?.spaceId, landed.spaceId, "not even when the space comes back");
});

for (const withOwner of [true, false]) test(`migration keeps existing finances in one space, ${withOwner ? "with" : "without"} an owner`, { skip: !adminUrl }, async t => {
  const { app, migrator, migrationUrl } = await isolatedDatabase(t);
  const previous = await mkdtemp(join(tmpdir(), "marvin-migrations-"));
  t.after(() => rm(previous, { recursive: true, force: true }));
  await cp(fileURLToPath(new URL("../migrations", import.meta.url)), previous, { recursive: true });
  const journalPath = join(previous, "meta/_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: { idx: number }[] };
  await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter(entry => entry.idx < 19) }));
  await migrateDatabase(migrationUrl, previous);

  const ids = Object.fromEntries(["user", "checking", "card", "category", "purchase", "transfer", "plan", "statement"].map(name => [name, randomUUID()]));
  if (withOwner) await migrator.pool.query("INSERT INTO auth_users (id, username, password_hash) VALUES ($1, 'ana', 'hash')", [ids.user]);
  await migrator.pool.query(`BEGIN;
    INSERT INTO accounts (id, name, type, currency, opening_balance_minor, opening_date) VALUES
      ('${ids.checking}', 'Conta', 'checking', 'BRL', 1000, '2026-01-01'), ('${ids.card}', 'Cartão', 'credit_card', 'BRL', 0, '2026-01-01');
    INSERT INTO credit_card_settings (account_id, closing_day, due_day, billing_timezone, reporting_account_id) VALUES ('${ids.card}', 20, 28, 'America/Sao_Paulo', '${ids.checking}');
    INSERT INTO categories (id, name, type) VALUES ('${ids.category}', 'Casa', 'expense');
    INSERT INTO transactions (id, kind, occurred_on, description, source, payment_method, idempotency_key, idempotency_payload_hash) VALUES
      ('${ids.purchase}', 'expense', '2026-01-10', 'Compra', 'manual', 'credit', 'old-purchase', 'hash'), ('${ids.transfer}', 'transfer', '2026-01-28', 'Fatura', 'manual', NULL, 'old-payment', 'hash');
    INSERT INTO account_entries (transaction_id, account_id, amount_minor) VALUES ('${ids.purchase}', '${ids.card}', -300), ('${ids.transfer}', '${ids.checking}', -300), ('${ids.transfer}', '${ids.card}', 300);
    INSERT INTO category_allocations (transaction_id, category_id, amount_minor) VALUES ('${ids.purchase}', '${ids.category}', -300);
    INSERT INTO installment_plans (id, purchase_transaction_id, total_amount_minor, installment_count) VALUES ('${ids.plan}', '${ids.purchase}', 300, 1);
    INSERT INTO card_statements (id, card_account_id, cycle_start_on, closing_on, due_on) VALUES ('${ids.statement}', '${ids.card}', '2025-12-21', '2026-01-20', '2026-01-28');
    INSERT INTO card_statement_items (statement_id, source_transaction_id, installment_plan_id, installment_number, item_type, amount_minor, description) VALUES ('${ids.statement}', '${ids.purchase}', '${ids.plan}', 1, 'purchase', 300, 'Compra');
    INSERT INTO statement_payments (statement_id, transfer_transaction_id, amount_minor) VALUES ('${ids.statement}', '${ids.transfer}', 300);
    INSERT INTO idempotency_claims (key, payload_hash, result) VALUES ('old-key', 'hash', '{"id":"kept"}');
    COMMIT`);
  const tables = ["accounts", "credit_card_settings", "categories", "transactions", "account_entries", "category_allocations", "installment_plans", "card_statements", "card_statement_items", "statement_payments", "idempotency_claims"];
  const snapshot = async () => {
    const result: Record<string, unknown> = {};
    for (const table of tables) result[table] = (await migrator.pool.query(`SELECT to_jsonb(t) - 'space_id' AS row FROM ${table} t ORDER BY (to_jsonb(t) - 'space_id')::text`)).rows;
    return result;
  };
  const before = await snapshot();
  await migrateDatabase(migrationUrl);
  assert.deepEqual(await snapshot(), before);

  if (!withOwner) {
    assert.equal((await migrator.pool.query("SELECT 1 FROM space_members")).rowCount, 0);
    await provisionOwner(migrator.db, "ana", password);
  }
  const { rows: [owner] } = await migrator.pool.query("SELECT id FROM auth_users WHERE owner");
  const access = (await createSpaceRepository(app.db).access(owner.id))!;
  assert.equal(access.role, "owner");
  assert.equal((await migrator.pool.query("SELECT 1 FROM financial_spaces")).rowCount, 1);
  const repository = createFinanceRepository(app.db, { spaceId: access.spaceId, actor: { userId: owner.id } });
  const finance = new FinanceService(repository);
  assert.equal(await finance.accountBalance(ids.checking!), 700n);
  assert.equal(await finance.accountBalance(ids.card!), 0n);
  assert.equal((await finance.statementDetail(ids.statement!)).payments.length, 1);
  await assert.rejects(repository.transaction(tx => tx.idempotency.claim("old-key", { another: "payload" })), { code: "IDEMPOTENCY_CONFLICT" });
  await assert.rejects(migrator.pool.query("UPDATE account_entries SET amount_minor = 1"), { code: "55000" });
});
