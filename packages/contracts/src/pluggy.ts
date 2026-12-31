import { z } from "zod";
import { currencySchema, dateSchema, derivedMinorAmountSchema, idSchema, minorAmountSchema } from "./primitives.ts";

const labelSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().min(1).max(500);
const contextSchema = z.string().trim().min(1).max(2000);
const clientSecretSchema = z.string().min(1).max(1024).refine(value => value.trim() === value);
const versionSchema = z.number().int().positive();
const timestampSchema = z.iso.datetime({ offset: true });

export const pluggySettingsSchema = z.object({
  clientId: idSchema.nullable(),
  configured: z.boolean(),
  reconciliationEnabled: z.boolean(),
  fromOn: dateSchema.nullable(),
  lastRunAt: timestampSchema.nullable(),
}).strict();

export const pluggySettingsInputSchema = z.object({
  clientId: idSchema,
  clientSecret: clientSecretSchema,
  reconciliationEnabled: z.boolean(),
  fromOn: dateSchema.optional(),
}).strict();

export const pluggySettingsPatchSchema = pluggySettingsInputSchema.partial()
  .refine(value => Object.keys(value).length > 0);

export const pluggyConnectionStatusSchema = z.enum(["active", "attention", "expired", "unauthorized", "unverified", "unavailable"]);
export const pluggyConnectionInputSchema = z.object({ itemId: idSchema, name: labelSchema }).strict();
/** A new authorization in Passport can issue another Item ID for the same bank. */
export const pluggyConnectionReplaceSchema = z.object({ connectionId: idSchema, itemId: idSchema }).strict();
export const pluggyConnectionRemoveSchema = z.object({ connectionId: idSchema }).strict();
export const pluggyAccountLinkSchema = z.object({
  connectionId: idSchema,
  externalAccountId: idSchema,
  accountId: idSchema.nullable(),
}).strict();
export const pluggyAccountLinksSchema = z.array(pluggyAccountLinkSchema).min(1).refine(links =>
  new Set(links.map(link => `${link.connectionId}/${link.externalAccountId}`)).size === links.length,
);

export const pluggyAccountTypeSchema = z.enum(["bank", "credit_card"]);
/** A movement the bank reports in a format Marvin cannot read. The person has to check it in the statement. */
export const pluggyUnreadableMovementSchema = z.object({
  id: idSchema,
  bookedOn: dateSchema.nullable(),
  description: descriptionSchema.nullable(),
}).strict();
export const pluggyConnectionAccountSchema = z.object({
  externalAccountId: idSchema,
  name: labelSchema,
  type: pluggyAccountTypeSchema,
  linkedAccountId: idSchema.nullable(),
  unreadable: z.array(pluggyUnreadableMovementSchema),
}).strict();

export const pluggyConnectionSchema = pluggyConnectionInputSchema.extend({
  id: idSchema,
  status: pluggyConnectionStatusSchema,
  lastCollectedAt: timestampSchema.nullable(),
  /** Whether any account is linked, even when the bank accounts could not be listed. */
  hasLinks: z.boolean(),
  accounts: z.array(pluggyConnectionAccountSchema),
}).strict();

export const pluggyRangeSchema = z.object({
  from: dateSchema,
  to: dateSchema,
}).strict().refine(value => value.from <= value.to, { path: ["to"] });

export const pluggyCoverageSchema = z.enum(["complete", "partial", "unknown", "unavailable"]);
export const pluggyMovementKindSchema = z.enum([
  "income", "expense", "credit_purchase", "transfer", "statement_payment", "installment", "refund", "unknown",
]);
/** `open_bill` is a card movement that already happened and sits in a bill that is not due yet. Pluggy reports it as PENDING. */
export const pluggyMovementStatusSchema = z.enum(["posted", "open_bill", "pending", "unknown"]);

export const pluggySnapshotTransactionSchema = z.object({
  id: idSchema,
  bookedOn: dateSchema.nullable(),
  occurredOn: dateSchema.nullable(),
  occurredAt: timestampSchema.nullable(),
  description: descriptionSchema,
  amountMinor: minorAmountSchema,
  kind: pluggyMovementKindSchema,
  status: pluggyMovementStatusSchema,
  category: z.string().trim().min(1).max(500).nullish(),
}).strict();

export const pluggySnapshotAccountSchema = z.object({
  connectionId: idSchema,
  externalAccountId: idSchema,
  name: labelSchema,
  type: pluggyAccountTypeSchema,
  currency: currencySchema,
  balanceMinor: minorAmountSchema.nullable(),
  collectedAt: timestampSchema.nullable(),
  coverage: pluggyCoverageSchema,
  transactions: z.array(pluggySnapshotTransactionSchema),
}).strict();

export const pluggySnapshotSchema = pluggyRangeSchema.safeExtend({
  source: z.literal("pluggy"),
  generatedAt: timestampSchema,
  coverage: pluggyCoverageSchema,
  connections: z.array(pluggyConnectionSchema.pick({ id: true, name: true, status: true, lastCollectedAt: true })),
  accounts: z.array(pluggySnapshotAccountSchema),
  overview: z.object({
    balanceMinor: derivedMinorAmountSchema.nullable(),
    incomeMinor: derivedMinorAmountSchema,
    expenseMinor: derivedMinorAmountSchema,
    resultMinor: derivedMinorAmountSchema,
    daily: z.array(z.object({ day: dateSchema, incomeMinor: derivedMinorAmountSchema, expenseMinor: derivedMinorAmountSchema })),
    categories: z.array(z.object({ name: z.string().nullable(), expenseMinor: derivedMinorAmountSchema })),
  }).optional(),
}).strict();

export const pluggyReconciliationCandidateSchema = z.object({
  transactionId: idSchema,
  occurredOn: dateSchema,
  amountMinor: minorAmountSchema,
  description: descriptionSchema,
  score: z.number().int().min(0).max(100),
  reasons: z.array(descriptionSchema),
}).strict();

export const pluggyReconciliationObservationSchema = pluggySnapshotTransactionSchema.extend({
  connectionId: idSchema,
  externalTransactionId: idSchema,
  externalAccountId: idSchema,
  accountId: idSchema,
  observedAt: timestampSchema,
  version: versionSchema,
  state: z.enum(["unmatched", "possible_duplicate", "divergence", "missing_local", "resolved"]),
  candidates: z.array(pluggyReconciliationCandidateSchema),
  linkedTransactionId: idSchema.nullable(),
  /** When the bank stopped reporting this movement. */
  removedAt: timestampSchema.nullable(),
}).strict();

export const pluggyCronTriggerSchema = z.object({ requestId: idSchema }).strict();

/** Only a hint that something changed. The data itself is always read from the Pluggy API. */
export const pluggyWebhookNoticeSchema = z.object({
  event: z.string().max(100),
  itemId: idSchema.optional(),
  clientId: idSchema.optional(),
});

export const pluggySyncSummarySchema = z.object({
  status: z.enum(["succeeded", "partial", "failed", "paused", "in_progress"]),
  lastRunAt: timestampSchema.nullable(),
  retrieved: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
}).strict();

export const pluggyAgentProposalSchema = z.object({
  observationId: idSchema,
  observationVersion: versionSchema,
  context: contextSchema,
}).strict();

export const pluggyReviewDecisionSchema = z.object({
  previewId: idSchema,
}).strict();

export type PluggySettings = z.infer<typeof pluggySettingsSchema>;
export type PluggyConnection = z.infer<typeof pluggyConnectionSchema>;
export type PluggyUnreadableMovement = z.infer<typeof pluggyUnreadableMovementSchema>;
export type PluggySnapshot = z.infer<typeof pluggySnapshotSchema>;
export type PluggySnapshotAccount = z.infer<typeof pluggySnapshotAccountSchema>;
export type PluggySnapshotTransaction = z.infer<typeof pluggySnapshotTransactionSchema>;
export type PluggyReconciliationObservation = z.infer<typeof pluggyReconciliationObservationSchema>;
export type PluggySyncSummary = z.infer<typeof pluggySyncSummarySchema>;

export const pluggyAgentObservationSchema = pluggyReconciliationObservationSchema.pick({
  id: true, version: true, description: true, amountMinor: true, occurredOn: true, bookedOn: true, kind: true,
  status: true, state: true, candidates: true, linkedTransactionId: true, removedAt: true,
}).extend({ accountName: labelSchema.nullable() }).strict();

export const pluggyAgentProposalResultSchema = z.object({
  observationId: idSchema,
  observationVersion: versionSchema,
}).strict();
