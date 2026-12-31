import { sql } from "drizzle-orm";
import type { AssignableSpaceRole, SpaceParticipants, SpaceRole, SpacesOverview } from "@finance/contracts";
import { assertManagesSpace, assertRemovesMember, canWriteSpace, DomainError, spaceForbidden } from "@finance/domain";
import { addBaseCategories } from "./base-categories.js";
import type { Database } from "./client.js";
import { defaultSpace, participation, type Participant } from "./scope.js";

const maxSpacesPerOwner = 20;
const maxPendingInvitations = 20;

export type SpaceAccess = { userId: string; spaceId: string; role: SpaceRole };

export async function createOwnedSpace(tx: Database, userId: string, name: string) {
  const { rows: [space] } = await tx.execute<{ id: string }>(sql`INSERT INTO financial_spaces (name) VALUES (${name}) RETURNING id`);
  await tx.execute(sql`INSERT INTO space_members (space_id, user_id, role) VALUES (${space!.id}, ${userId}, 'owner')`);
  await tx.execute(sql`SELECT set_config('app.space_id', ${space!.id}, true)`);
  await addBaseCategories(tx, space!.id);
  return space!.id;
}

async function memberRole(tx: Database, spaceId: string, userId: string) {
  const { rows: [row] } = await tx.execute<{ role: SpaceRole }>(sql`
    SELECT role FROM space_members WHERE space_id = ${spaceId}::uuid AND user_id = ${userId}::uuid`);
  return row?.role;
}

/** Serializes participation changes of one space. NO KEY keeps it out of the way of foreign key checks from financial writes. */
async function lockSpace(tx: Database, spaceId: string, userId: string) {
  await tx.execute(sql`SELECT id FROM financial_spaces WHERE id = ${spaceId}::uuid FOR NO KEY UPDATE`);
  return memberRole(tx, spaceId, userId);
}

/** Without write access nobody can manage their own links, so shared accounts are released for the others. */
async function stopPluggy(tx: Database, spaceId: string, userId: string) {
  await tx.execute(sql`SELECT set_config('app.space_id', ${spaceId}, true)`);
  await tx.execute(sql`UPDATE pluggy_settings SET reconciliation_enabled = false, revision = revision + 1
    WHERE space_id = ${spaceId}::uuid AND user_id = ${userId}::uuid`);
  await tx.execute(sql`DELETE FROM pluggy_account_links WHERE space_id = ${spaceId}::uuid AND user_id = ${userId}::uuid`);
}

export function createSpaceRepository(db: Database) {
  async function readAccess(actor: Participant, spaceId = ""): Promise<SpaceAccess | null> {
    const { rows: [row] } = await db.execute<{ user_id: string; space_id: string; role: SpaceRole }>(sql`
      SELECT m.user_id, m.space_id, m.role ${participation(actor, spaceId || null)}`);
    return row ? { userId: row.user_id, spaceId: row.space_id, role: row.role } : null;
  }

  return {
    /** Resolves a requested space, or the default one, only for an active participant. */
    access: (userId: string, spaceId?: string) => readAccess({ userId }, spaceId),

    /** Service credentials act for the installation owner, inside a single space. */
    serviceAccess: (spaceId?: string) => readAccess("service", spaceId),

    /** Every active participation that may write. Collections without a signed-in person start from here. */
    async writers(): Promise<SpaceAccess[]> {
      const { rows } = await db.execute<{ user_id: string; space_id: string; role: SpaceRole }>(sql`
        SELECT m.user_id, m.space_id, m.role FROM space_members m JOIN auth_users u ON u.id = m.user_id AND u.is_active
        WHERE m.role <> 'viewer' ORDER BY m.joined_at, m.space_id, m.user_id`);
      return rows.map(row => ({ userId: row.user_id, spaceId: row.space_id, role: row.role }));
    },

    async allIds() {
      const { rows } = await db.execute<{ id: string }>(sql`SELECT id FROM financial_spaces ORDER BY created_at, id`);
      return rows.map(row => row.id);
    },

    async overview(userId: string): Promise<SpacesOverview> {
      const { rows: [row] } = await db.execute<SpacesOverview>(sql`
        WITH own AS (SELECT ${defaultSpace(sql`${userId}::uuid`)} AS id)
        SELECT (SELECT coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'owner', a.username, 'role', m.role,
              'memberCount', (SELECT count(*) FROM space_members c WHERE c.space_id = s.id), 'isDefault', s.id IS NOT DISTINCT FROM own.id)
            ORDER BY s.id IS NOT DISTINCT FROM own.id DESC, lower(s.name), s.id), '[]')
          FROM space_members m JOIN financial_spaces s ON s.id = m.space_id
          JOIN space_members o ON o.space_id = s.id AND o.role = 'owner' JOIN auth_users a ON a.id = o.user_id
          WHERE m.user_id = ${userId}::uuid) AS spaces,
          (SELECT coalesce(json_agg(json_build_object('id', i.id, 'spaceName', s.name, 'role', i.role, 'invitedBy', a.username, 'expiresAt', i.expires_at)
            ORDER BY i.expires_at, i.id), '[]')
          FROM space_invitations i JOIN auth_users u ON u.username = i.username
          JOIN financial_spaces s ON s.id = i.space_id JOIN auth_users a ON a.id = i.invited_by
          WHERE u.id = ${userId}::uuid AND i.expires_at > now()) AS invitations
        FROM own`);
      return { spaces: row!.spaces, invitations: row!.invitations.map(invitation => ({ ...invitation, expiresAt: new Date(invitation.expiresAt).toISOString() })) };
    },

    async create(userId: string, name: string) {
      return db.transaction(async tx => {
        await tx.execute(sql`SELECT id FROM auth_users WHERE id = ${userId}::uuid FOR UPDATE`);
        const { rows: [owned] } = await tx.execute<{ total: number }>(sql`
          SELECT count(*)::int AS total FROM space_members WHERE user_id = ${userId}::uuid AND role = 'owner'`);
        if (owned!.total >= maxSpacesPerOwner) throw new DomainError("CONFLICT", `Você já administra ${maxSpacesPerOwner} espaços.`);
        return createOwnedSpace(tx, userId, name);
      });
    },

    async rename(userId: string, spaceId: string, name: string) {
      await db.transaction(async tx => {
        assertManagesSpace(await lockSpace(tx, spaceId, userId));
        await tx.execute(sql`UPDATE financial_spaces SET name = ${name} WHERE id = ${spaceId}::uuid`);
      });
    },

    async participants(userId: string, spaceId: string): Promise<SpaceParticipants> {
      const role = await memberRole(db, spaceId, userId);
      if (!role) throw spaceForbidden();
      const members = await db.execute<{ user_id: string; username: string; role: SpaceRole }>(sql`
        SELECT m.user_id, u.username, m.role FROM space_members m JOIN auth_users u ON u.id = m.user_id
        WHERE m.space_id = ${spaceId}::uuid ORDER BY m.role <> 'owner', u.username`);
      const invitations = role === "owner" ? (await db.execute<{ id: string; username: string; role: AssignableSpaceRole; expires_at: Date }>(sql`
        SELECT id, username, role, expires_at FROM space_invitations
        WHERE space_id = ${spaceId}::uuid AND expires_at > now() ORDER BY username`)).rows : [];
      return {
        viewerId: userId,
        members: members.rows.map(row => ({ userId: row.user_id, username: row.username, role: row.role })),
        invitations: invitations.map(row => ({ id: row.id, username: row.username, role: row.role, expiresAt: new Date(row.expires_at).toISOString() })),
      };
    },

    /** Succeeds for unknown usernames too, so the answer never reveals which accounts exist. */
    async invite(userId: string, spaceId: string, username: string, role: AssignableSpaceRole) {
      return db.transaction(async tx => {
        assertManagesSpace(await lockSpace(tx, spaceId, userId));
        const member = await tx.execute(sql`SELECT 1 FROM space_members m JOIN auth_users u ON u.id = m.user_id
          WHERE m.space_id = ${spaceId}::uuid AND u.username = ${username}`);
        if (member.rowCount) throw new DomainError("CONFLICT", "Esta pessoa já participa do espaço.");
        await tx.execute(sql`DELETE FROM space_invitations WHERE space_id = ${spaceId}::uuid AND (expires_at <= now() OR username = ${username})`);
        const { rows: [pending] } = await tx.execute<{ total: number }>(sql`
          SELECT count(*)::int AS total FROM space_invitations WHERE space_id = ${spaceId}::uuid`);
        if (pending!.total >= maxPendingInvitations) throw new DomainError("CONFLICT", "Há convites pendentes demais. Cancele algum para continuar.");
        const { rows: [invitation] } = await tx.execute<{ id: string }>(sql`
          INSERT INTO space_invitations (space_id, username, role, invited_by, expires_at)
          VALUES (${spaceId}, ${username}, ${role}, ${userId}, now() + interval '7 days') RETURNING id`);
        return invitation!.id;
      });
    },

    async cancelInvitation(userId: string, spaceId: string, invitationId: string) {
      await db.transaction(async tx => {
        assertManagesSpace(await lockSpace(tx, spaceId, userId));
        const removed = await tx.execute(sql`DELETE FROM space_invitations WHERE id = ${invitationId}::uuid AND space_id = ${spaceId}::uuid`);
        if (!removed.rowCount) throw new DomainError("NOT_FOUND", "Convite não encontrado.");
      });
    },

    /** Consumes an invitation addressed to this user. Accepting twice, or after expiry, finds nothing. */
    async answerInvitation(userId: string, invitationId: string, accept: boolean) {
      return db.transaction(async tx => {
        const { rows: [invitation] } = await tx.execute<{ space_id: string; role: AssignableSpaceRole }>(sql`
          DELETE FROM space_invitations i USING auth_users u
          WHERE i.id = ${invitationId}::uuid AND u.id = ${userId}::uuid AND u.is_active AND u.username = i.username AND i.expires_at > now()
          RETURNING i.space_id, i.role`);
        if (!invitation) throw new DomainError("NOT_FOUND", "Convite não encontrado ou expirado.");
        if (accept) {
          await tx.execute(sql`INSERT INTO space_members (space_id, user_id, role)
            VALUES (${invitation.space_id}, ${userId}, ${invitation.role}) ON CONFLICT DO NOTHING`);
        }
        return invitation.space_id;
      });
    },

    async changeRole(userId: string, spaceId: string, memberId: string, role: AssignableSpaceRole) {
      await db.transaction(async tx => {
        assertManagesSpace(await lockSpace(tx, spaceId, userId));
        const updated = await tx.execute(sql`UPDATE space_members SET role = ${role}
          WHERE space_id = ${spaceId}::uuid AND user_id = ${memberId}::uuid AND role <> 'owner'`);
        if (!updated.rowCount) throw new DomainError("NOT_FOUND", "Participante não encontrado.");
        if (!canWriteSpace(role)) await stopPluggy(tx, spaceId, memberId);
      });
    },

    /** Revokes access and stops the participant's Pluggy work here. Shared history stays. */
    async removeMember(userId: string, spaceId: string, memberId: string) {
      await db.transaction(async tx => {
        const role = await lockSpace(tx, spaceId, userId);
        assertRemovesMember({ userId, role }, { userId: memberId, role: await memberRole(tx, spaceId, memberId) });
        // First, so it waits for the person's writes in progress before touching what they may hold.
        await tx.execute(sql`DELETE FROM space_members WHERE space_id = ${spaceId}::uuid AND user_id = ${memberId}::uuid`);
        // An invitation sent again while the person was accepting the previous one would let them back in.
        await tx.execute(sql`DELETE FROM space_invitations i USING auth_users u
          WHERE i.space_id = ${spaceId}::uuid AND u.id = ${memberId}::uuid AND i.username = u.username`);
        await stopPluggy(tx, spaceId, memberId);
      });
    },
  };
}
