import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const authUsers = pgTable("auth_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  owner: boolean("owner").notNull().default(true),
  financialCycleStartDay: integer("financial_cycle_start_day").notNull().default(1),
  dashboardPeriodMode: text("dashboard_period_mode").notNull().default("calendar"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  check("auth_users_username_valid", sql`${table.username} ~ '^[a-z0-9][a-z0-9_.-]{2,63}$'`),
  check("auth_users_owner_only", sql`${table.owner} = true`),
  check("auth_users_financial_cycle_start_day_valid", sql`${table.financialCycleStartDay} BETWEEN 1 AND 31`),
  check("auth_users_dashboard_period_mode_valid", sql`${table.dashboardPeriodMode} IN ('calendar', 'financial')`),
  uniqueIndex("auth_users_single_owner").on(table.owner),
]);
export const authSessions = pgTable("auth_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  csrfToken: text("csrf_token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [index("auth_sessions_expiry_idx").on(table.expiresAt)]);
export const authLoginAttempts = pgTable("auth_login_attempts", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});
