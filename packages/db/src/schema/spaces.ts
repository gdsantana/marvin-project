import { sql } from "drizzle-orm";
import { check, index, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { AssignableSpaceRole, SpaceRole } from "@finance/contracts";
import { authUsers } from "./auth.js";

// Migration 0017 adds `space_id` to every financial and Pluggy table. It is deliberately absent from the
// Drizzle tables: PostgreSQL fills it from `app.space_id` and row security filters by it, so a repository
// can neither forget the filter nor choose another space. See ADR 0022.
export const financialSpaces = pgTable("financial_spaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [check("financial_spaces_name_valid", sql`length(trim(${table.name})) > 0 AND char_length(${table.name}) <= 80`)]);

export const spaceMembers = pgTable("space_members", {
  spaceId: uuid("space_id").notNull().references(() => financialSpaces.id, { onDelete: "restrict" }),
  userId: uuid("user_id").notNull().references(() => authUsers.id, { onDelete: "restrict" }),
  role: text("role").$type<SpaceRole>().notNull(),
  joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.spaceId, table.userId] }),
  uniqueIndex("space_members_single_owner").on(table.spaceId).where(sql`${table.role} = 'owner'`),
  index("space_members_user_idx").on(table.userId),
  check("space_members_role_valid", sql`${table.role} IN ('owner', 'editor', 'viewer')`),
]);

export const spaceInvitations = pgTable("space_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  spaceId: uuid("space_id").notNull().references(() => financialSpaces.id, { onDelete: "restrict" }),
  username: text("username").notNull(),
  role: text("role").$type<AssignableSpaceRole>().notNull(),
  invitedBy: uuid("invited_by").notNull().references(() => authUsers.id, { onDelete: "restrict" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [
  unique("space_invitations_space_username_unique").on(table.spaceId, table.username),
  index("space_invitations_username_idx").on(table.username),
  check("space_invitations_role_valid", sql`${table.role} IN ('editor', 'viewer')`),
  check("space_invitations_username_valid", sql`${table.username} ~ '^[a-z0-9][a-z0-9_.-]{2,63}$'`),
]);
