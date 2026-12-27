import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createAuthRepository, provisionOwner } from "./auth.js";
import { hashPassword, verifyPassword } from "./password.js";
import { createTestSchema, testDatabaseUrl } from "./test-database.js";

const password = "a long test password";

test("password hashes use explicit scrypt costs and reject malformed hashes", async () => {
  const hash = await hashPassword(password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword("wrong", hash), false);
  // The right password must still fail when the stored hash was altered or uses other costs.
  for (const stored of [`${hash}$ignored`, hash.replace("$32768$", "$16384$"), "scrypt$bad"]) assert.equal(await verifyPassword(password, stored), false);
});

describe("owner authentication", { skip: !testDatabaseUrl }, () => {
  let database: Awaited<ReturnType<typeof createTestSchema>>;
  let auth: ReturnType<typeof createAuthRepository>;
  before(async () => { database = await createTestSchema(); auth = createAuthRepository(database.db); });
  after(() => database.close());
  beforeEach(async () => {
    await database.pool.query("DELETE FROM auth_sessions; DELETE FROM auth_login_attempts; DELETE FROM auth_users");
    await provisionOwner(database.db, "owner", password);
  });
  const signIn = async (secret = password) => {
    const login = await auth.login("owner", secret);
    assert.equal(login.status, "authenticated");
    if (login.status !== "authenticated") throw new Error("login failed");
    return login;
  };

  test("only one owner can exist, in the application and in the database", async () => {
    await assert.rejects(provisionOwner(database.db, "another", password), /já existe/);
    await assert.rejects(database.pool.query("INSERT INTO auth_users (username, password_hash) VALUES ('another', 'hash')"), { code: "23505" });
  });

  test("sessions store only the token hash, refuse altered tokens and end at logout", async () => {
    assert.deepEqual(await auth.login("unknown", password), { status: "invalid" });
    assert.deepEqual(await auth.login("owner", "wrong"), { status: "invalid" });
    const { token, csrfToken } = await signIn();
    const session = await auth.readSession(token);
    assert.equal(session?.username, "owner");
    assert.equal(session.csrfToken, csrfToken);
    assert.notEqual((await database.pool.query("SELECT token_hash FROM auth_sessions")).rows[0].token_hash, token);
    assert.equal(await auth.readSession(`${token}x`), null);
    assert.equal(await auth.readSession((token.startsWith("A") ? "B" : "A") + token.slice(1)), null);
    await auth.revokeSession(token);
    assert.equal(await auth.readSession(token), null);
  });

  test("dashboard preferences start at the calendar month and keep concurrent changes to different fields", async () => {
    const { token } = await signIn();
    const session = (await auth.readSession(token))!;
    assert.deepEqual(session.dashboardPreferences, { cycleStartDay: 1, periodMode: "calendar" });
    await Promise.all([
      auth.updateDashboardPreferences(session.userId, { cycleStartDay: 21 }),
      auth.updateDashboardPreferences(session.userId, { periodMode: "financial" }),
    ]);
    const expected = { cycleStartDay: 21, periodMode: "financial" };
    assert.deepEqual((await auth.readSession(token))?.dashboardPreferences, expected);
    await assert.rejects(auth.updateDashboardPreferences(session.userId, { cycleStartDay: 32 }));
    assert.deepEqual(await auth.readOwnerPreferences(), expected);
  });

  test("resetting the password revokes open sessions and the old password", async () => {
    const { token } = await signIn();
    await provisionOwner(database.db, "owner", "another long password", true);
    assert.equal(await auth.readSession(token), null);
    assert.deepEqual(await auth.login("owner", password), { status: "invalid" });
    await signIn("another long password");
  });

  test("concurrent failures are limited to five and block even the right password until the window ends", async () => {
    const attempts = await Promise.all(Array.from({ length: 9 }, () => createAuthRepository(database.db).login("unknown", "wrong")));
    assert.equal(attempts.filter(attempt => attempt.status === "invalid").length, 5);
    assert.equal(attempts.filter(attempt => attempt.status === "rate_limited").length, 4);
    assert.deepEqual(await auth.login("owner", password), { status: "rate_limited" });
    await database.pool.query("UPDATE auth_login_attempts SET reset_at = now() - interval '1 second'");
    await signIn();
  });

  test("expired sessions and a deactivated owner lose access", async () => {
    const expired = await signIn();
    await database.pool.query("UPDATE auth_sessions SET expires_at = now() - interval '1 second'");
    assert.equal(await auth.readSession(expired.token), null);
    const active = await signIn();
    await database.pool.query("UPDATE auth_users SET is_active = false");
    assert.equal(await auth.readSession(active.token), null);
    assert.deepEqual(await auth.login("owner", password), { status: "invalid" });
    assert.equal(await auth.readOwnerPreferences(), null);
  });
});
