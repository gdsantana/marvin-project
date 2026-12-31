import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authUsers } from "./auth.js";
import { accounts, transactions } from "./tables.js";

export const pluggySettings = pgTable("pluggy_settings", {
  userId: uuid("user_id").primaryKey().references(() => authUsers.id),
  clientId: uuid("client_id").notNull(),
  encryptedSecret: text("encrypted_secret").notNull(),
  reconciliationEnabled: boolean("reconciliation_enabled").notNull().default(false),
  fromOn: date("from_on"),
  revision: integer("revision").notNull().default(1),
}, table => [
  check("pluggy_settings_revision_positive", sql`${table.revision} > 0`),
  check("pluggy_settings_secret_envelope", sql`${table.encryptedSecret} ~ '^[1-9][0-9]{0,8}[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-][A-Za-z0-9_-]+$' AND char_length(${table.encryptedSecret}) <= 6194`),
]);

export const pluggyConnections = pgTable("pluggy_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => pluggySettings.userId),
  itemId: uuid("item_id").notNull(),
  name: text("name").notNull(),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  removedAt: timestamp("removed_at", { withTimezone: true }),
}, table => [
  unique("pluggy_connections_user_item_unique").on(table.userId, table.itemId),
  unique("pluggy_connections_user_id_unique").on(table.userId, table.id),
  check("pluggy_connections_name_length", sql`char_length(${table.name}) BETWEEN 1 AND 200`),
  check("pluggy_connections_lease_pair", sql`(${table.leaseToken} IS NULL) = (${table.leaseExpiresAt} IS NULL)`),
]);

export type StoredPluggyUnreadable = { id: string; bookedOn: string | null; description: string | null };

export const pluggyAccountLinks = pgTable("pluggy_account_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  connectionId: uuid("connection_id").notNull(),
  externalAccountId: uuid("external_account_id").notNull(),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  checkpointAt: timestamp("checkpoint_at", { withTimezone: true }),
  unreadable: jsonb("unreadable").$type<StoredPluggyUnreadable[]>().notNull().default([]),
}, table => [
  foreignKey({
    name: "pluggy_account_links_connection_fk",
    columns: [table.userId, table.connectionId],
    foreignColumns: [pluggyConnections.userId, pluggyConnections.id],
  }),
  unique("pluggy_account_links_external_unique").on(table.connectionId, table.externalAccountId),
  unique("pluggy_account_links_local_unique").on(table.userId, table.accountId),
]);

export type StoredPluggyCandidate = {
  transactionId: string;
  occurredOn: string;
  amountMinor: string;
  description: string;
  score: number;
  reasons: string[];
};

export const pluggyObservations = pgTable("pluggy_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  connectionId: uuid("connection_id").notNull(),
  externalAccountId: uuid("external_account_id").notNull(),
  externalTransactionId: uuid("external_transaction_id").notNull(),
  providerId: text("provider_id"),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  bookedOn: date("booked_on"),
  occurredOn: date("occurred_on"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  description: text("description").notNull(),
  kind: text("kind", { enum: ["income", "expense", "credit_purchase", "transfer", "statement_payment", "installment", "refund", "unknown"] }).notNull(),
  status: text("status", { enum: ["posted", "open_bill", "pending", "unknown"] }).notNull(),
  state: text("state", { enum: ["unmatched", "possible_duplicate", "divergence", "missing_local", "resolved"] }).notNull(),
  candidates: jsonb("candidates").$type<StoredPluggyCandidate[]>().notNull(),
  fingerprint: text("fingerprint").notNull(),
  version: integer("version").notNull().default(1),
  proposalContext: text("proposal_context"),
  linkedTransactionId: uuid("linked_transaction_id").references(() => transactions.id),
  deferredUntil: timestamp("deferred_until", { withTimezone: true }),
  removedAt: timestamp("removed_at", { withTimezone: true }),
}, table => [
  foreignKey({
    name: "pluggy_observations_connection_fk",
    columns: [table.userId, table.connectionId],
    foreignColumns: [pluggyConnections.userId, pluggyConnections.id],
  }),
  unique("pluggy_observations_provider_unique").on(table.connectionId, table.externalAccountId, table.externalTransactionId),
  // A transfer between two linked accounts has one bank movement on each side. The key is the bank account because the Marvin account may be swapped.
  unique("pluggy_observations_external_transaction_unique").on(table.connectionId, table.externalAccountId, table.linkedTransactionId),
  unique("pluggy_observations_user_id_unique").on(table.userId, table.id),
  index("pluggy_observations_queue").on(table.userId, table.state, table.observedAt),
  check("pluggy_observations_version_positive", sql`${table.version} > 0`),
  check("pluggy_observations_fingerprint_valid", sql`${table.fingerprint} ~ '^[0-9a-f]{64}$'`),
  check("pluggy_observations_kind_valid", sql`${table.kind} IN ('income', 'expense', 'credit_purchase', 'transfer', 'statement_payment', 'installment', 'refund', 'unknown')`),
  check("pluggy_observations_status_valid", sql`${table.status} IN ('posted', 'open_bill', 'pending', 'unknown')`),
  check("pluggy_observations_state_valid", sql`${table.state} IN ('unmatched', 'possible_duplicate', 'divergence', 'missing_local', 'resolved')`),
]);

export const pluggyRuns = pgTable("pluggy_runs", {
  userId: uuid("user_id").notNull().references(() => pluggySettings.userId),
  requestId: uuid("request_id").notNull(),
  scheduledOn: date("scheduled_on"),
  revision: integer("revision").notNull(),
  status: text("status", { enum: ["in_progress", "succeeded", "partial", "failed"] }).notNull().default("in_progress"),
  leaseToken: uuid("lease_token").notNull(),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  retrieved: integer("retrieved").notNull().default(0),
  pending: integer("pending").notNull().default(0),
}, table => [
  unique("pluggy_runs_user_request_unique").on(table.userId, table.requestId),
  uniqueIndex("pluggy_runs_user_day_unique").on(table.userId, table.scheduledOn),
  index("pluggy_runs_last_finished").on(table.userId, table.finishedAt),
  check("pluggy_runs_status_valid", sql`${table.status} IN ('in_progress', 'succeeded', 'partial', 'failed')`),
  check("pluggy_runs_counts_nonnegative", sql`${table.retrieved} >= 0 AND ${table.pending} >= 0`),
]);

export const pluggyReviewPreviews = pgTable("pluggy_review_previews", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  observationId: uuid("observation_id").notNull(),
  observationVersion: integer("observation_version").notNull(),
  revision: integer("revision").notNull(),
  action: text("action", { enum: ["link", "reject", "defer", "create", "correct", "refund", "replace"] }).notNull(),
  payload: jsonb("payload").notNull(),
  payloadHash: text("payload_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  transactionId: uuid("transaction_id").references(() => transactions.id),
}, table => [
  foreignKey({
    name: "pluggy_review_previews_observation_fk",
    columns: [table.userId, table.observationId],
    foreignColumns: [pluggyObservations.userId, pluggyObservations.id],
  }),
  check("pluggy_review_previews_action_valid", sql`${table.action} IN ('link', 'reject', 'defer', 'create', 'correct', 'refund', 'replace')`),
  check("pluggy_review_previews_hash_valid", sql`${table.payloadHash} ~ '^[0-9a-f]{64}$'`),
]);
