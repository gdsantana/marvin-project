import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { createDatabase } from "./client.js";
import { createAuthRepository, provisionOwner, provisionParticipant } from "./auth.js";
import { hashPassword, verifyPassword } from "./password.js";

test("password hashes use explicit scrypt costs and reject malformed hashes", async () => {
  const hash = await hashPassword("a long test password");
  assert.equal(await verifyPassword("a long test password", hash), true);
  assert.equal(await verifyPassword("wrong", hash), false);
  assert.equal(await verifyPassword("wrong", hash + "$ignored"), false);
  assert.equal(await verifyPassword("wrong", "scrypt$bad"), false);
});

const url = process.env.DATABASE_URL_TEST;
test("owner login persists limits and revocable sessions without creating a second owner", { skip: !url }, async () => {
  const admin = new Pool({ connectionString: url });
  const schema = `auth_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const { db, pool } = createDatabase(url!, { options: `-c search_path=${schema}` });
  try {
    const folder = new URL("../migrations/", import.meta.url);
    for (const file of (await readdir(folder)).filter(name => name.endsWith(".sql")).sort()) {
      for (const statement of (await readFile(new URL(file, folder), "utf8")).split("--> statement-breakpoint").filter(part => part.trim())) await pool.query(statement);
    }
    await assert.rejects(provisionParticipant(db, "guest", "a long test password"), /conta proprietária/);
    const auth = createAuthRepository(db);
    await provisionOwner(db, "owner", "a long test password");
    await assert.rejects(provisionOwner(db, "another", "a long test password"));
    await assert.rejects(pool.query("INSERT INTO auth_users (username, password_hash, owner) VALUES ('another', 'hash', true)"));
    assert.deepEqual(await auth.login("unknown", "wrong"), { status: "invalid" });
    assert.deepEqual(await auth.login("owner", "wrong"), { status: "invalid" });
    const login = await auth.login("owner", "a long test password");
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") throw new Error("login failed");
    const session = await createAuthRepository(db).readSession(login.token);
    assert.equal(session?.username, "owner");
    assert.match(session!.userId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(session!.dashboardPreferences, { cycleStartDay: 1, periodMode: "calendar" });
    await Promise.all([
      auth.updateDashboardPreferences(session!.userId, { cycleStartDay: 21 }),
      auth.updateDashboardPreferences(session!.userId, { periodMode: "financial" }),
    ]);
    assert.deepEqual((await auth.readSession(login.token))?.dashboardPreferences, { cycleStartDay: 21, periodMode: "financial" });
    await assert.rejects(auth.updateDashboardPreferences(session!.userId, { cycleStartDay: 32 }));
    assert.equal(await auth.readSession(`${login.token}x`), null);
    assert.notEqual((await pool.query("SELECT token_hash FROM auth_sessions")).rows[0].token_hash, login.token);
    await auth.revokeSession(login.token);
    assert.equal(await auth.readSession(login.token), null);
    const next = await auth.login("owner", "a long test password");
    assert.equal(next.status, "authenticated");
    if (next.status !== "authenticated") throw new Error("login failed");
    await provisionOwner(db, "owner", "another long password", true);
    assert.equal(await auth.readSession(next.token), null);
    assert.deepEqual(await auth.login("owner", "a long test password"), { status: "invalid" });
    await pool.query("DELETE FROM auth_login_attempts");
    const attempts = await Promise.all(Array.from({ length: 9 }, () => createAuthRepository(db).login("unknown", "wrong")));
    assert.equal(attempts.filter(attempt => attempt.status === "invalid").length, 5);
    assert.equal(attempts.filter(attempt => attempt.status === "rate_limited").length, 4);

    // Another account's success cannot renew guesses against the owner, and the global cap bounds them all.
    await provisionParticipant(db, "guest", "a long test password");
    await assert.rejects(provisionParticipant(db, "guest", "a long test password"), /já existe/);
    await assert.rejects(provisionParticipant(db, "owner", "a long test password", "reset-password"), /provision-owner/);
    for (let attempt = 0; attempt < 5; attempt++) assert.deepEqual(await auth.login("owner", "wrong"), { status: "invalid" });
    assert.equal((await auth.login("guest", "a long test password")).status, "authenticated");
    assert.deepEqual(await createAuthRepository(db).login("owner", "another long password"), { status: "rate_limited" });
    await pool.query("UPDATE auth_login_attempts SET count = 30 WHERE key = 'global'");
    assert.deepEqual(await auth.login("guest", "a long test password"), { status: "rate_limited" });
    assert.equal((await pool.query("SELECT 1 FROM auth_login_attempts WHERE key LIKE 'username:%' AND count > 0 AND count < 5")).rowCount, 0, "a global refusal spends no username attempt");
    await provisionParticipant(db, "guest", "a renewed long password", "reset-password");
    const guest = await auth.login("guest", "a renewed long password");
    assert.equal(guest.status, "authenticated");
    await provisionParticipant(db, "guest", null, "deactivate");
    if (guest.status === "authenticated") assert.equal(await auth.readSession(guest.token), null);
    assert.deepEqual(await auth.login("guest", "a renewed long password"), { status: "invalid" });
    await assert.rejects(provisionParticipant(db, "guest", "a renewed long password", "reset-password"), /--reactivate/);
    await assert.rejects(provisionParticipant(db, "hermes", "a renewed long password"), /reservado/);
    await provisionParticipant(db, "guest", "a renewed long password", "reactivate");
    assert.equal((await auth.login("guest", "a renewed long password")).status, "authenticated");
    await pool.query("UPDATE auth_login_attempts SET reset_at = now() - interval '1 second'");
    const renewed = await auth.login("owner", "another long password");
    assert.equal(renewed.status, "authenticated");
    if (renewed.status !== "authenticated") throw new Error("login failed");
    await pool.query("UPDATE auth_sessions SET expires_at = now() - interval '1 second'");
    assert.equal(await auth.readSession(renewed.token), null);
    await pool.query("UPDATE auth_users SET is_active = false");
    assert.deepEqual(await auth.login("owner", "another long password"), { status: "invalid" });
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
