import { z } from "zod";
import { idSchema } from "./primitives.ts";

export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{2,63}$/, "Informe um usuário válido.");
/** Header that names the financial space of a Web request. Absent means the user's own space. */
export const SPACE_HEADER = "x-finance-space";
export const spaceRoleSchema = z.enum(["owner", "editor", "viewer"]);
export const assignableSpaceRoleSchema = z.enum(["editor", "viewer"]);
export const spaceNameSchema = z.string().trim().min(1).max(80);

export const spaceSchema = z.object({
  id: idSchema, name: spaceNameSchema, owner: usernameSchema, role: spaceRoleSchema, memberCount: z.number().int().positive(), isDefault: z.boolean(),
});
export const receivedInvitationSchema = z.object({
  id: idSchema, spaceName: spaceNameSchema, role: assignableSpaceRoleSchema, invitedBy: usernameSchema, expiresAt: z.iso.datetime(),
});
export const spacesOverviewSchema = z.object({ spaces: z.array(spaceSchema), invitations: z.array(receivedInvitationSchema) });

export const spaceMemberSchema = z.object({ userId: idSchema, username: usernameSchema, role: spaceRoleSchema });
export const sentInvitationSchema = z.object({
  id: idSchema, username: usernameSchema, role: assignableSpaceRoleSchema, expiresAt: z.iso.datetime(),
});
export const spaceParticipantsSchema = z.object({ viewerId: idSchema, members: z.array(spaceMemberSchema), invitations: z.array(sentInvitationSchema) });

export const spaceNameInputSchema = z.object({ name: spaceNameSchema }).strict();
export const inviteParticipantSchema = z.object({ username: usernameSchema, role: assignableSpaceRoleSchema }).strict();
export const changeSpaceRoleSchema = z.object({ role: assignableSpaceRoleSchema }).strict();

export const answerInvitationSchema = z.object({ accept: z.boolean() }).strict();

export type SpaceRole = z.infer<typeof spaceRoleSchema>;
export type AssignableSpaceRole = z.infer<typeof assignableSpaceRoleSchema>;
export type Space = z.infer<typeof spaceSchema>;
export type SpacesOverview = z.infer<typeof spacesOverviewSchema>;
export type SpaceParticipants = z.infer<typeof spaceParticipantsSchema>;
