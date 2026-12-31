import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "./client.js";
import { hashPassword, verifyPassword } from "./password.js";
import { OwnerProvisionError } from "./provision-config.js";
import { createOwnedSpace } from "./spaces.js";

export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const dummyHash = `scrypt$32768$8$3$${"0".repeat(32)}$${"0".repeat(128)}`;
type DashboardPreferences = { cycleStartDay: number; periodMode: "calendar" | "financial" };
export type AuthSession = { userId: string; username: string; csrfToken: string; expiresAt: number; dashboardPreferences: DashboardPreferences };

const usernameAttempts = 5;
const globalAttempts = 30;
// A bounded set of buckets, identical for known and unknown usernames, so limits reveal no account.
const usernameBucket = (username: string) => `username:${digest(username).slice(0, 4)}`;

async function reserveAttempt(db: Database, key: string, limit: number) {
  const attempt = await db.execute(sql`
    INSERT INTO auth_login_attempts (key, count, reset_at) VALUES (${key}, 1, now() + interval '15 minutes')
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN auth_login_attempts.reset_at <= now() THEN 1 ELSE auth_login_attempts.count + 1 END,
      reset_at = CASE WHEN auth_login_attempts.reset_at <= now() THEN now() + interval '15 minutes' ELSE auth_login_attempts.reset_at END
    WHERE auth_login_attempts.reset_at <= now() OR auth_login_attempts.count < ${limit}
    RETURNING key`);
  return Boolean(attempt.rowCount);
}

async function returnAttempt(db: Database, key: string) {
  await db.execute(sql`UPDATE auth_login_attempts SET count = greatest(count - 1, 0) WHERE key = ${key}`);
}

export function createAuthRepository(db: Database) {
  return {
    async login(username: string, password: string) {
      // Reserve before the expensive hash. The global bucket bounds hashing when usernames vary.
      const bucket = usernameBucket(username);
      if (!await reserveAttempt(db, bucket, usernameAttempts)) return { status: "rate_limited" as const };
      if (!await reserveAttempt(db, "global", globalAttempts)) {
        // No password was checked, so the attempt does not count against this username.
        await returnAttempt(db, bucket);
        return { status: "rate_limited" as const };
      }
      const users = await db.execute<{ id: string; password_hash: string; is_active: boolean }>(sql`SELECT id, password_hash, is_active FROM auth_users WHERE username = ${username}`);
      const user = users.rows[0];
      const valid = await verifyPassword(password, user?.password_hash ?? dummyHash);
      if (!valid || !user?.is_active) return { status: "invalid" as const };
      const token = randomBytes(32).toString("base64url");
      const csrfToken = randomBytes(32).toString("base64url");
      const created = await db.transaction(async tx => {
        // Lock the owner while issuing a session so a concurrent password reset revokes it too.
        const current = await tx.execute(sql`SELECT id FROM auth_users WHERE id = ${user.id} AND password_hash = ${user.password_hash} AND is_active = true FOR UPDATE`);
        if (!current.rowCount) return false;
        await tx.execute(sql`DELETE FROM auth_sessions WHERE expires_at <= now()`);
        await tx.execute(sql`INSERT INTO auth_sessions (token_hash, user_id, csrf_token, expires_at) VALUES (${digest(token)}, ${user.id}, ${csrfToken}, now() + interval '7 days')`);
        // Clear only this username. Another account's success must not renew guesses against the owner.
        await tx.execute(sql`DELETE FROM auth_login_attempts WHERE key = ${bucket} OR reset_at <= now()`);
        await returnAttempt(tx, "global");
        return true;
      });
      return created ? { status: "authenticated" as const, token, csrfToken } : { status: "invalid" as const };
    },
    async readSession(token: string | undefined): Promise<AuthSession | null> {
      if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const result = await db.execute<DashboardPreferences & { user_id: string; username: string; csrf_token: string; expires_at: Date }>(sql`
        SELECT s.user_id, u.username, s.csrf_token, s.expires_at,
          u.financial_cycle_start_day AS "cycleStartDay", u.dashboard_period_mode AS "periodMode"
        FROM auth_sessions s
        JOIN auth_users u ON u.id = s.user_id
        WHERE s.token_hash = ${digest(token)} AND s.expires_at > now() AND u.is_active = true`);
      const row = result.rows[0];
      return row ? {
        userId: row.user_id, username: row.username, csrfToken: row.csrf_token, expiresAt: new Date(row.expires_at).getTime(),
        dashboardPreferences: { cycleStartDay: row.cycleStartDay, periodMode: row.periodMode },
      } : null;
    },
    /** The database allows a single owner, so service clients read that profile without a session. */
    async readDashboardPreferences(userId: string): Promise<DashboardPreferences | null> {
      const result = await db.execute<DashboardPreferences>(sql`
        SELECT financial_cycle_start_day AS "cycleStartDay", dashboard_period_mode AS "periodMode"
        FROM auth_users WHERE id = ${userId} AND is_active`);
      return result.rows[0] ?? null;
    },
    async updateDashboardPreferences(userId: string, update: Partial<DashboardPreferences>): Promise<DashboardPreferences | null> {
      const result = await db.execute<DashboardPreferences>(sql`
        UPDATE auth_users SET
          financial_cycle_start_day = COALESCE(${update.cycleStartDay ?? null}, financial_cycle_start_day),
          dashboard_period_mode = COALESCE(${update.periodMode ?? null}, dashboard_period_mode)
        WHERE id = ${userId} AND is_active
        RETURNING financial_cycle_start_day AS "cycleStartDay", dashboard_period_mode AS "periodMode"`);
      return result.rows[0] ?? null;
    },
    async revokeSession(token: string) {
      await db.execute(sql`DELETE FROM auth_sessions WHERE token_hash = ${digest(token)}`);
    },
  };
}

async function provisionCredentials(username: string, password: string) {
  if (!/^[a-z0-9][a-z0-9_.-]{2,63}$/.test(username) || password.length < 12 || password.length > 1024) throw new OwnerProvisionError("Use usuário com 3 a 64 caracteres, letras minúsculas, números, ponto, sublinhado ou hífen, começando por letra ou número; senha de 12 a 1024 caracteres.");
  return hashPassword(password);
}

async function resetCredentials(tx: Database, userId: string, username: string, hash: string) {
  await tx.execute(sql`UPDATE auth_users SET password_hash = ${hash}, is_active = true WHERE id = ${userId}`);
  await tx.execute(sql`DELETE FROM auth_sessions WHERE user_id = ${userId}`);
  await tx.execute(sql`DELETE FROM auth_login_attempts WHERE key IN (${usernameBucket(username)}, 'global')`);
}

export async function provisionOwner(db: Database, username: string, password: string, resetPassword = false) {
  const hash = await provisionCredentials(username, password);
  await db.transaction(async tx => {
    await tx.execute(sql`LOCK TABLE auth_users IN SHARE ROW EXCLUSIVE MODE`);
    const existing = await tx.execute<{ id: string; username: string }>(sql`SELECT id, username FROM auth_users WHERE owner`);
    const owner = existing.rows[0];
    if (owner) {
      if (!resetPassword || owner.username !== username) throw new OwnerProvisionError("Conta proprietária já existe. Para redefinir sua senha use --reset-password com o mesmo usuário.");
      await resetCredentials(tx, owner.id, username, hash);
      return;
    }
    if (resetPassword) throw new OwnerProvisionError("Conta proprietária inexistente.");
    const { rows: [created] } = await tx.execute<{ id: string }>(sql`
      INSERT INTO auth_users (username, password_hash, owner) VALUES (${username}, ${hash}, true) RETURNING id`);
    // The migration keeps earlier data in a space without participants until the owner exists.
    const adopted = await tx.execute(sql`INSERT INTO space_members (space_id, user_id, role)
      SELECT s.id, ${created!.id}, 'owner' FROM financial_spaces s
      WHERE NOT EXISTS (SELECT 1 FROM space_members m WHERE m.space_id = s.id) ORDER BY s.created_at, s.id LIMIT 1`);
    if (!adopted.rowCount) await createOwnedSpace(tx, created!.id, "Minhas finanças");
  });
}

export type ParticipantAction = "create" | "reset-password" | "deactivate" | "reactivate";

/** Accounts for other people. Each one starts with an empty space of its own and sees nothing else until it accepts an invitation. */
export async function provisionParticipant(db: Database, username: string, password: string | null, action: ParticipantAction = "create") {
  const hash = action === "deactivate" ? null : await provisionCredentials(username, password ?? "");
  await db.transaction(async tx => {
    await tx.execute(sql`LOCK TABLE auth_users IN SHARE ROW EXCLUSIVE MODE`);
    const { rows } = await tx.execute<{ id: string; username: string; owner: boolean; is_active: boolean }>(sql`SELECT id, username, owner, is_active FROM auth_users WHERE owner OR username = ${username}`);
    if (!rows.some(row => row.owner)) throw new OwnerProvisionError("Crie primeiro a conta proprietária com pnpm db:provision-owner.");
    const account = rows.find(row => row.username === username);
    if (account?.owner) throw new OwnerProvisionError("Esta é a conta proprietária. Use pnpm db:provision-owner.");
    if (action === "create") {
      // Revisions record the username next to these actors.
      if (["hermes", "local-user"].includes(username)) throw new OwnerProvisionError("Este nome é reservado ao histórico do sistema. Escolha outro usuário.");
      if (account) throw new OwnerProvisionError("Este usuário já existe. Para redefinir a senha use --reset-password.");
      const { rows: [created] } = await tx.execute<{ id: string }>(sql`
        INSERT INTO auth_users (username, password_hash) VALUES (${username}, ${hash}) RETURNING id`);
      await createOwnedSpace(tx, created!.id, "Minhas finanças");
      return;
    }
    if (!account) throw new OwnerProvisionError("Usuário inexistente.");
    if (action === "reset-password" && !account.is_active) {
      throw new OwnerProvisionError("Usuário desativado. Use --reactivate para definir uma nova senha e devolver o acesso aos espaços em que participa.");
    }
    if (hash) return resetCredentials(tx, account.id, username, hash);
    await tx.execute(sql`UPDATE auth_users SET is_active = false WHERE id = ${account.id}`);
    await tx.execute(sql`DELETE FROM auth_sessions WHERE user_id = ${account.id}`);
    // Release the shared accounts this person followed, in every space, so the others can link them.
    await tx.execute(sql`UPDATE pluggy_settings SET reconciliation_enabled = false, revision = revision + 1 WHERE user_id = ${account.id}`);
    await tx.execute(sql`DELETE FROM pluggy_account_links WHERE user_id = ${account.id}`);
  });
}

/** Shared spaces whose administrator can no longer sign in, so nobody invites, removes or changes roles there. */
export async function countUnmanagedSpaces(db: Database, username: string) {
  const { rows: [row] } = await db.execute<{ total: number }>(sql`
    SELECT count(*)::int AS total FROM space_members m JOIN auth_users u ON u.id = m.user_id AND NOT u.is_active
    WHERE u.username = ${username} AND m.role = 'owner'
      AND EXISTS (SELECT 1 FROM space_members o WHERE o.space_id = m.space_id AND o.user_id <> m.user_id)`);
  return row!.total;
}

/** Hands over every space the first person administers and the second one already takes part in. The first stays as an editor. */
export async function transferSpaces(db: Database, from: string, to: string) {
  return db.transaction(async tx => {
    const { rows } = await tx.execute<{ id: string; username: string; owner: boolean; is_active: boolean }>(sql`
      SELECT id, username, owner, is_active FROM auth_users WHERE username IN (${from}, ${to}) FOR UPDATE`);
    const current = rows.find(row => row.username === from), next = rows.find(row => row.username === to);
    if (!current || !next || current === next) throw new OwnerProvisionError("Informe dois usuários existentes e diferentes.");
    if (current.owner) throw new OwnerProvisionError("A conta proprietária não transfere seus espaços, pois as integrações dependem deles.");
    if (!next.is_active) throw new OwnerProvisionError("Quem vai administrar precisa estar com a conta ativa.");
    const { rows: spaces } = await tx.execute<{ id: string }>(sql`SELECT s.id FROM financial_spaces s
      WHERE EXISTS (SELECT 1 FROM space_members m WHERE m.space_id = s.id AND m.user_id = ${current.id} AND m.role = 'owner')
        AND EXISTS (SELECT 1 FROM space_members m WHERE m.space_id = s.id AND m.user_id = ${next.id}) ORDER BY s.id FOR NO KEY UPDATE OF s`);
    if (!spaces.length) throw new OwnerProvisionError(`${to} não participa de nenhum espaço administrado por ${from}.`);
    for (const { id } of spaces) {
      await tx.execute(sql`UPDATE space_members SET role = 'editor' WHERE space_id = ${id} AND user_id = ${current.id}`);
      await tx.execute(sql`UPDATE space_members SET role = 'owner', joined_at = now() WHERE space_id = ${id} AND user_id = ${next.id}`);
    }
    // Everyone keeps a space of their own, which is where they land without choosing one.
    const own = await tx.execute(sql`SELECT 1 FROM space_members WHERE user_id = ${current.id} AND role = 'owner' LIMIT 1`);
    if (!own.rowCount) await createOwnedSpace(tx, current.id, "Minhas finanças");
    return spaces.length;
  });
}
