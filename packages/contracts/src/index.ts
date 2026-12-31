import { z } from "zod";

import { currencySchema, dateSchema, derivedMinorAmountSchema, idSchema, minorAmountSchema, openingDebtAmountSchema, positiveMinorAmountSchema } from "./primitives.ts";

export { currencySchema, dateSchema, derivedMinorAmountSchema, idSchema, minorAmountSchema, positiveMinorAmountSchema } from "./primitives.ts";

// Records remain sparse, including empty periods; literal record keys are exhaustive in Zod.
const currencyMapKeySchema = z.string().refine(value => currencySchema.safeParse(value).success, "Somente BRL é suportado");
function isIanaTimeZone(value: string): boolean { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }
export * from "./panel.ts";
export const financialCycleStartDaySchema = z.number().int().min(1).max(31);
export const dashboardPreferencesSchema = z.object({
  cycleStartDay: financialCycleStartDaySchema,
  periodMode: z.enum(["calendar", "financial"]),
});
export type DashboardPreferences = z.infer<typeof dashboardPreferencesSchema>;
export const dashboardPreferencesUpdateSchema = z.union([
  dashboardPreferencesSchema.pick({ cycleStartDay: true }).strict(),
  dashboardPreferencesSchema.pick({ periodMode: true }).strict(),
]);
export const idempotencyKeySchema = z.string().trim().min(1).max(200);

export const accountTypeSchema = z.enum(["checking", "savings", "cash", "credit_card", "investment"]);
import { investmentCategorySchema } from "./investment-lots.ts";
export * from "./investment-lots.ts";
// Explicit optional keys also expose each supported class in MCP tools/list.
function categoryFields<T extends z.ZodType>(value: T) {
  return z.strictObject({
    fixed_income: value.optional(), stocks: value.optional(), real_estate_funds: value.optional(), crypto: value.optional(),
  } satisfies Record<z.infer<typeof investmentCategorySchema>, z.ZodOptional<T>>);
}
export const openingInvestmentsSchema = categoryFields(positiveMinorAmountSchema).refine(
  values => Object.keys(values).length > 0, "Informe ao menos um valor aplicado.",
);
const investmentPositionAmountsSchema = categoryFields(
  z.union([z.literal("0"), positiveMinorAmountSchema]));
const positionUuidSchema = idSchema.toLowerCase();
export const reserveSettingsSchema = z.object({
  goalMinor: positiveMinorAmountSchema.nullable(),
  goalMonths: z.number().int().positive().max(2147483647).optional(),
  essentialCategoryIds: z.array(positionUuidSchema).max(500).refine(ids => new Set(ids).size === ids.length),
  version: positionUuidSchema.nullable(),
}).strict().refine(s => s.goalMonths === undefined || s.goalMinor === null, "Escolha uma meta em reais ou meses.");
export type ReserveSettings = z.infer<typeof reserveSettingsSchema>;

const purposeSchema = z.object({
  reserveByCategory: categoryFields(positiveMinorAmountSchema),
  liquidity: categoryFields(z.string().trim().min(1).max(80)).optional(),
  reserveNetPrincipalMinor: minorAmountSchema.optional(),
  strategicNetPrincipalMinor: minorAmountSchema.optional(),
  reserveGainMinor: minorAmountSchema.optional(),
  strategicGainMinor: minorAmountSchema.optional(),
}).strict();
export const investmentPositionInputSchema = z.object({
  accountId: positionUuidSchema,
  referenceOn: dateSchema,
  cashMinor: minorAmountSchema,
  byCategory: investmentPositionAmountsSchema,
  purpose: purposeSchema.optional(),
  usesOpeningCash: z.boolean().optional(),
  replacesId: positionUuidSchema.optional(),
}).strict();
export const reclassifyPositionSchema = z.object({
  accountId: positionUuidSchema, referenceOn: dateSchema,
  expectedPositionId: positionUuidSchema.nullable(),
  category: investmentCategorySchema, amountMinor: positiveMinorAmountSchema,
  fromPurpose: z.enum(["strategic", "reserve"]), toPurpose: z.enum(["strategic", "reserve"]),
  liquidity: z.string().trim().min(1).max(80).optional(),
}).strict().refine(input => input.fromPurpose !== input.toPurpose && (!input.liquidity || input.toPurpose === "reserve"),
  "Confira as finalidades de origem e destino e a liquidez da reserva.");
export type ReclassifyPosition = z.infer<typeof reclassifyPositionSchema>;
export const investmentPositionQuerySchema = z.object({ accountId: positionUuidSchema });
export const investmentPositionSchema = investmentPositionInputSchema.extend({
  id: idSchema.nullable(),
  source: z.enum(["opening", "manual", "hermes"]),
  recordedAt: z.iso.datetime().nullable(),
  totalMinor: derivedMinorAmountSchema.nullable(),
  knownTotalMinor: derivedMinorAmountSchema,
  sharesInTenthsOfPercent: z.partialRecord(investmentCategorySchema, z.number().int().min(0).max(1000)),
  locked: z.boolean().optional(),
  previousOn: dateSchema.nullable(),
  changeByCategory: z.partialRecord(investmentCategorySchema, derivedMinorAmountSchema),
});
export const investmentPositionHistorySchema = z.array(investmentPositionSchema);
export type InvestmentPositionInput = z.infer<typeof investmentPositionInputSchema>;
export type InvestmentPosition = z.infer<typeof investmentPositionSchema>;

export const investmentFlowSchema = z.enum(["contribution", "cash_return"]);
export type InvestmentFlow = z.infer<typeof investmentFlowSchema>;
export const categoryTypeSchema = z.enum(["income", "expense"]);
export const paymentMethodSchema = z.enum(["pix", "debit", "credit", "bank_transfer", "cash", "other"]);
export const transactionKindSchema = z.enum(["expense", "income", "transfer", "refund", "adjustment", "investment"]);
export const transactionSourceSchema = z.enum(["manual", "hermes", "import"]);
export const reviewStatusSchema = z.enum(["confirmed", "needs_review"]);
export const billingModeSchema = z.enum(["manual", "automatic"]);
export const statementStatusSchema = z.enum(["open", "closed", "paid", "partially_paid", "overdue"]);

export const institutionSchema = z.object({ id: idSchema, name: z.string().trim().min(1), isArchived: z.boolean().default(false) });
export const createInstitutionSchema = z.object({ name: z.string().trim().min(1).max(200) });
export const accountSchema = z.object({
  id: idSchema, institutionId: idSchema.nullable(), name: z.string().trim().min(1), type: accountTypeSchema,
  currency: currencySchema, openingBalanceMinor: minorAmountSchema, openingDate: dateSchema, openingInvestments: openingInvestmentsSchema.nullish(), isArchived: z.boolean().default(false),
});
export const creditCardSettingsInputSchema = z.object({
  reportingAccountId: idSchema.nullable().optional(),
  creditLimitMinor: minorAmountSchema.nullable(), closingDay: z.number().int().min(1).max(31),
  dueDay: z.number().int().min(1).max(31), billingTimezone: z.string().min(1).refine(isIanaTimeZone, "Use um fuso horário IANA válido"), billingMode: billingModeSchema.default("manual"),
});
export const createAccountSchema = accountSchema.omit({ id: true, isArchived: true, openingInvestments: true }).extend({ openingReserveByCategory: openingInvestmentsSchema.optional(), openingInvestments: openingInvestmentsSchema.optional(), cardSettings: creditCardSettingsInputSchema.optional() }).superRefine((account, ctx) => {
  if (account.openingReserveByCategory && !account.openingInvestments) ctx.addIssue({ code: "custom", path: ["openingReserveByCategory"], message: "Informe os totais aplicados na abertura." });
  if (account.type === "credit_card" && !account.cardSettings) ctx.addIssue({ code: "custom", path: ["cardSettings"], message: "Configuração obrigatória para cartão" });
  if (account.type !== "credit_card" && account.cardSettings) ctx.addIssue({ code: "custom", path: ["cardSettings"], message: "Configuração de cartão não se aplica a esta conta" });
  if (account.type === "investment" && !account.institutionId) ctx.addIssue({ code: "custom", path: ["institutionId"], message: "Selecione a instituição da conta de investimento." });
  if (account.type !== "investment" && account.openingInvestments) ctx.addIssue({ code: "custom", path: ["openingInvestments"], message: "Valores aplicados na abertura exigem uma conta de investimento." });
});
export const correctOpeningBalanceSchema = z.object({
  accountId: idSchema, expectedOpeningBalanceMinor: minorAmountSchema, openingBalanceMinor: minorAmountSchema,
  reason: z.string().trim().min(1).max(500),
}).strict();
export type CorrectOpeningBalanceInput = z.infer<typeof correctOpeningBalanceSchema>;
export const allocateOpeningDebtSchema = z.object({
  cardAccountId: idSchema, statementId: idSchema.optional(), sourceStatementId: idSchema.optional(),
  amountMinor: openingDebtAmountSchema, confirmsOutstandingDebt: z.literal(true),
  reason: z.string().trim().min(1).max(500).optional(),
}).strict().refine(input => !input.reason || Boolean(input.sourceStatementId && input.statementId), {
  message: "Informe a fatura de origem e a de destino para corrigir o vínculo.",
});
export type AllocateOpeningDebtInput = z.infer<typeof allocateOpeningDebtSchema>;
export const creditCardSettingsSchema = creditCardSettingsInputSchema.extend({ accountId: idSchema });
export const categorySchema = z.object({ id: idSchema, name: z.string().trim().min(1), type: categoryTypeSchema, parentId: idSchema.nullable(), isArchived: z.boolean().default(false) });
export const createCategorySchema = categorySchema.omit({ id: true, isArchived: true });
export const allocationInputSchema = z.object({ categoryId: idSchema.nullable(), amountMinor: positiveMinorAmountSchema });
export const transactionMetadataSchema = z.object({
  occurredOn: dateSchema, postedOn: dateSchema.nullable().optional(), description: z.string().trim().min(1).max(500),
  counterpartyName: z.string().trim().max(200).nullable().optional(), notes: z.string().max(2000).nullable().optional(),
  source: transactionSourceSchema.default("manual"), reviewStatus: reviewStatusSchema.default("confirmed"),
});
export const createIncomeSchema = transactionMetadataSchema.extend({ accountId: idSchema, amountMinor: positiveMinorAmountSchema, categoryId: idSchema.nullable(), paymentMethod: paymentMethodSchema.optional() });
export const createExpenseSchema = transactionMetadataSchema.extend({
  accountId: idSchema, amountMinor: positiveMinorAmountSchema, paymentMethod: paymentMethodSchema,
  allocations: z.array(allocationInputSchema).min(1),
});
export const createTransferSchema = transactionMetadataSchema.extend({ fromAccountId: idSchema, toAccountId: idSchema, amountMinor: positiveMinorAmountSchema });
export const createCreditPurchaseSchema = transactionMetadataSchema.extend({
  cardAccountId: idSchema, totalAmountMinor: positiveMinorAmountSchema, installmentCount: z.number().int().min(1).max(120),
  allocations: z.array(allocationInputSchema).min(1), statementMode: billingModeSchema.optional(),
});
export const createCashbackSchema = transactionMetadataSchema.extend({
  accountId: idSchema, amountMinor: positiveMinorAmountSchema, categoryId: idSchema.nullable(), cardStatementId: idSchema.optional(),
});
export const createRefundSchema = transactionMetadataSchema.extend({
  originalTransactionId: idSchema, amountMinor: positiveMinorAmountSchema, accountId: idSchema,
});
export const createExpenseForecastSchema = z.object({
  accountId: idSchema, expectedOn: dateSchema, amountMinor: positiveMinorAmountSchema, categoryId: idSchema.nullable(),
  description: z.string().trim().min(1).max(500),
});
export const realizeExpenseForecastSchema = z.object({
  occurredOn: dateSchema, postedOn: dateSchema.nullable().optional(), paymentMethod: paymentMethodSchema,
  source: transactionSourceSchema.default("manual"), reviewStatus: reviewStatusSchema.default("confirmed"),
});
export const expenseForecastStatusSchema = z.enum(["projected", "realized", "cancelled"]);
export const expenseForecastSchema = createExpenseForecastSchema.extend({
  id: idSchema, currency: currencySchema, status: expenseForecastStatusSchema,
  realizedTransactionId: idSchema.nullable(), createdAt: z.iso.datetime(),
});
export const correctTransactionSchema = z.object({
  transactionId: idSchema, reason: z.string().trim().min(1).max(1000),
  // partial() keeps the default, which would confirm a pending transaction when only its description changes.
  metadata: transactionMetadataSchema.partial().omit({ occurredOn: true, postedOn: true, source: true }).extend({ reviewStatus: reviewStatusSchema.optional() }),
  allocations: z.array(allocationInputSchema).min(1).optional(),
});
export const reversalReplacementSchema = z.discriminatedUnion("kind", [
  createIncomeSchema.extend({ kind: z.literal("income") }),
  createExpenseSchema.extend({ kind: z.literal("expense") }),
  createTransferSchema.extend({ kind: z.literal("transfer") }),
]);
export const reverseTransactionSchema = z.object({
  transactionId: idSchema, occurredOn: dateSchema, reason: z.string().trim().min(1).max(1000),
  replacement: reversalReplacementSchema.optional(),
});
export const transactionAuditContextSchema = z.object({ actor: z.string().trim().min(1).max(200), source: transactionSourceSchema });
export const createStatementSchema = z.object({
  cardAccountId: idSchema, cycleStartOn: dateSchema, closingOn: dateSchema, dueOn: dateSchema,
});
export const createStatementAdjustmentSchema = transactionMetadataSchema.extend({
  cardAccountId: idSchema, statementId: idSchema.optional(), amountMinor: positiveMinorAmountSchema,
  confirmsUnrecordedDebt: z.literal(true),
});
export type CreateStatementAdjustmentInput = z.infer<typeof createStatementAdjustmentSchema>;
export const payStatementSchema = transactionMetadataSchema.extend({ statementId: idSchema, fromAccountId: idSchema, amountMinor: positiveMinorAmountSchema });
export const reportQuerySchema = z.object({ from: dateSchema, to: dateSchema, currency: currencySchema.optional() }).refine(value => value.from <= value.to, { path: ["to"], message: "A data final deve ser igual ou posterior à inicial" });
export const transactionFilterSchema = z.object({
  accountId: idSchema.optional(), categoryId: idSchema.optional(), search: z.string().trim().min(1).max(100).optional(),
});
export type TransactionFilter = z.infer<typeof transactionFilterSchema>;
export const transactionLimitSchema = z.number().int().min(1).max(500);
const queryLimitSchema = z.string().regex(/^\d{1,3}$/).transform(Number).pipe(transactionLimitSchema);
export const transactionHistoryQuerySchema = transactionFilterSchema.extend({ limit: queryLimitSchema.optional() });
const queryFlagSchema = z.enum(["true", "false"]).default("false").transform(value => value === "true");
/** Transactions the panel lists under the latest ones. */
/** `latestTransactions` reads the newest ones up to today and skips cancelled ones, whatever the period. */
export const workspaceQuerySchema = reportQuerySchema.safeExtend({
  statementsTo: dateSchema.optional(), includeTransactions: queryFlagSchema, latestTransactions: queryLimitSchema.optional(),
});
export const idempotentRequestSchema = z.object({ idempotencyKey: idempotencyKeySchema });

export const accountWithBalanceSchema = accountSchema.extend({
  balanceMinor: derivedMinorAmountSchema,
  availableCreditMinor: derivedMinorAmountSchema.nullable().optional(),
  hasUnallocatedOpeningDebt: z.boolean().optional(),
});
export const institutionResponseSchema = institutionSchema;
export const accountResponseSchema = accountWithBalanceSchema;
export const categoryResponseSchema = categorySchema;
export const entryResponseSchema = z.object({
  id: idSchema, accountId: idSchema, accountName: z.string(), accountType: accountTypeSchema, currency: currencySchema, amountMinor: minorAmountSchema,
});
export const allocationResponseSchema = z.object({
  id: idSchema.optional(), categoryId: idSchema.nullable(), categoryName: z.string().nullable(), categoryType: categoryTypeSchema.nullable(), amountMinor: minorAmountSchema,
});
export const transactionResponseSchema = z.object({
  id: idSchema, kind: transactionKindSchema, occurredOn: dateSchema, postedOn: dateSchema.nullable(), description: z.string(),
  counterpartyName: z.string().nullable(), paymentMethod: paymentMethodSchema.nullable(), notes: z.string().nullable(),
  source: transactionSourceSchema, reviewStatus: reviewStatusSchema, relatedTransactionId: idSchema.nullable(),
  investmentFlow: investmentFlowSchema.optional(),
  entries: z.array(entryResponseSchema), allocations: z.array(allocationResponseSchema),
  revisions: z.array(z.object({ id: idSchema, revisionNumber: z.number().int().positive(), reason: z.string(), actor: z.string(), source: transactionSourceSchema, createdAt: z.iso.datetime() })).default([]),
  reversalOfTransactionId: idSchema.nullable().default(null), reversedByTransactionIds: z.array(idSchema).default([]),
  canReverse: z.boolean().default(false),
});
export const statementItemResponseSchema = z.object({
  id: idSchema, statementId: idSchema, sourceTransactionId: idSchema, installmentPlanId: idSchema.nullable(),
  installmentNumber: z.number().int().positive().nullable(), itemType: z.enum(["purchase", "interest", "fee", "refund", "cashback", "adjustment"]),
  amountMinor: minorAmountSchema, description: z.string(),
});
export const statementPaymentResponseSchema = z.object({ id: idSchema, statementId: idSchema, transferTransactionId: idSchema, amountMinor: positiveMinorAmountSchema });
export const cardStatementSchema = z.object({ id: idSchema, cardAccountId: idSchema, cycleStartOn: dateSchema, closingOn: dateSchema, dueOn: dateSchema, status: statementStatusSchema });
export const statementDetailSchema = z.object({
  id: idSchema, cardAccountId: idSchema, cardAccountName: z.string(), currency: currencySchema,
  cycleStartOn: dateSchema, closingOn: dateSchema, dueOn: dateSchema, status: statementStatusSchema,
  items: z.array(statementItemResponseSchema), payments: z.array(statementPaymentResponseSchema),
  openingDebtMinor: openingDebtAmountSchema.nullable().optional(),
  billedMinor: derivedMinorAmountSchema, paidMinor: derivedMinorAmountSchema, remainingMinor: derivedMinorAmountSchema, creditBalanceMinor: derivedMinorAmountSchema,
});
export const monthlyReportSchema = z.record(currencyMapKeySchema, z.object({ incomeMinor: derivedMinorAmountSchema, expenseMinor: derivedMinorAmountSchema, netMinor: derivedMinorAmountSchema }));
export const categoryReportSchema = z.array(z.object({
  currency: currencySchema, categoryId: idSchema.nullable(), categoryName: z.string().nullable(),
  incomeMinor: derivedMinorAmountSchema, expenseMinor: derivedMinorAmountSchema, netMinor: derivedMinorAmountSchema,
}));
export const spendingReportQuerySchema = reportQuerySchema.safeExtend({ accountId: idSchema.optional() });
export const spendingMethodSchema = z.enum(["credit", "debit", "pix", "other"]);
export const spendingReportSchema = z.object({
  categories: z.array(z.object({ categoryId: idSchema.nullable(), categoryName: z.string().nullable(), amountMinor: derivedMinorAmountSchema })),
  paymentMethods: z.array(z.object({ method: spendingMethodSchema, amountMinor: derivedMinorAmountSchema })),
});
export type SpendingReport = z.infer<typeof spendingReportSchema>;
const investmentScopeSchema = z.object({
  activity: z.object({
    purchasesMinor: derivedMinorAmountSchema,
    exitsMinor: derivedMinorAmountSchema,
    incomeMinor: derivedMinorAmountSchema,
    realizedMinor: derivedMinorAmountSchema,
  }).nullable(),
  cashMinor: derivedMinorAmountSchema,
  contributionCount: z.number().int().nonnegative(), contributionMinor: derivedMinorAmountSchema,
  cashReturnCount: z.number().int().nonnegative(), cashReturnMinor: derivedMinorAmountSchema,
  openingByCategory: z.partialRecord(investmentCategorySchema, derivedMinorAmountSchema),
});
const allocationSchema = z.object({
  byCategory: z.partialRecord(investmentCategorySchema, derivedMinorAmountSchema),
  amountMinor: derivedMinorAmountSchema,
  gainMinor: derivedMinorAmountSchema.nullable(),
});
const portfolioSchema = z.object({
  strategic: allocationSchema, reserve: allocationSchema,
  incomplete: z.boolean(), immediateMinor: derivedMinorAmountSchema.optional(),
  liquidity: z.array(z.object({ accountId: idSchema, category: investmentCategorySchema, amountMinor: derivedMinorAmountSchema, terms: z.string().nullable(), lotId: idSchema.optional(), assetName: z.string().optional(), valueOn: dateSchema.optional(), immediate: z.boolean().optional() })),
});
export type Portfolio = z.infer<typeof portfolioSchema>;
const investmentSummarySchema = z.object({
  financialWealthMinor: derivedMinorAmountSchema.nullable(),
  knownFinancialWealthMinor: derivedMinorAmountSchema,
  portfolio: portfolioSchema,
  reserve: z.object({
    settings: reserveSettingsSchema,
    targetMinor: derivedMinorAmountSchema.nullable(),
    progressBasisPoints: derivedMinorAmountSchema.nullable(),
    monthlyEssentialMinor: derivedMinorAmountSchema.nullable(),
    coverageHundredths: derivedMinorAmountSchema.nullable(),
    expensesFrom: dateSchema, expensesBefore: dateSchema,
  }),
  bankCashMinor: derivedMinorAmountSchema,
  checkingCashMinor: derivedMinorAmountSchema.optional(),
  consolidated: investmentScopeSchema,
  accounts: z.array(investmentScopeSchema.extend({ positionId: idSchema.optional(), portfolio: portfolioSchema, referenceOn: dateSchema, lastOperationOn: dateSchema.optional(), accountId: idSchema, name: z.string(), openingDate: dateSchema })),
});
export type InvestmentScope = z.infer<typeof investmentScopeSchema>;
export type InvestmentSummary = z.infer<typeof investmentSummarySchema>;
export const monthlySummarySchema = z.object({
  from: dateSchema, to: dateSchema, investments: investmentSummarySchema.optional(), balancesByCurrency: z.record(currencyMapKeySchema, derivedMinorAmountSchema),
  incomeMinorByCurrency: z.record(currencyMapKeySchema, derivedMinorAmountSchema), expenseMinorByCurrency: z.record(currencyMapKeySchema, derivedMinorAmountSchema),
});
export const monthlySeriesSchema = z.array(monthlySummarySchema);
export const maxReportTrendMonths = 24;
export const reportTrendsQuerySchema = reportQuerySchema.refine(({ from, to }) => {
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  return month(to) - month(from) < maxReportTrendMonths;
}, { path: ["to"], message: `Consulte até ${maxReportTrendMonths} meses por vez` });
export const reportTrendsSchema = z.array(z.object({
  from: dateSchema, to: dateSchema, categories: categoryReportSchema,
  investments: z.object({
    knownFinancialWealthMinor: derivedMinorAmountSchema, investedMinor: derivedMinorAmountSchema, incomplete: z.boolean(),
    contributionMinor: derivedMinorAmountSchema, cashReturnMinor: derivedMinorAmountSchema,
    incomeMinor: derivedMinorAmountSchema, realizedMinor: derivedMinorAmountSchema,
  }).optional(),
}));
export type ReportTrend = z.infer<typeof reportTrendsSchema>[number];
export const dashboardReportQuerySchema = reportQuerySchema.safeExtend({
  seriesFrom: dateSchema, cycleStartDay: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(financialCycleStartDaySchema).optional(),
}).refine(value => value.seriesFrom <= value.to, { path: ["seriesFrom"], message: "A série deve começar até a data final" });
export const dashboardReportSchema = z.object({ summary: monthlySummarySchema, categories: categoryReportSchema, series: monthlySeriesSchema });
export type DashboardReport = z.infer<typeof dashboardReportSchema>;
export const dailySpendingSchema = z.array(z.object({ date: dateSchema, expenseMinor: derivedMinorAmountSchema }));
export type DailySpending = z.infer<typeof dailySpendingSchema>[number];
export const reportDetailsQuerySchema = reportQuerySchema.safeExtend({ trendsFrom: dateSchema, previousFrom: dateSchema.optional(), previousTo: dateSchema.optional() })
  .refine(({ trendsFrom, to }) => reportTrendsQuerySchema.safeParse({ from: trendsFrom, to }).success, { path: ["trendsFrom"], message: `Consulte até ${maxReportTrendMonths} meses por vez` })
  .refine(({ previousFrom, previousTo, from }) => previousFrom === undefined ? previousTo === undefined : previousTo !== undefined && previousFrom <= previousTo && previousTo < from,
    { path: ["previousTo"], message: "Informe um período anterior completo" });
export const reportDetailsSchema = z.object({
  trends: reportTrendsSchema, days: dailySpendingSchema, previous: z.object({ categories: categoryReportSchema, days: dailySpendingSchema }).nullable(),
});
export const statementForecastEntrySchema = z.object({ statementId: idSchema, dueOn: dateSchema, billedMinor: derivedMinorAmountSchema, paidMinor: derivedMinorAmountSchema, remainingMinor: derivedMinorAmountSchema });
export const statementForecastSchema = z.record(currencyMapKeySchema, z.array(statementForecastEntrySchema));
export const createdIdResponseSchema = z.object({ id: idSchema });
export const persistedResultSchema = <T extends z.ZodType>(value: T) => z.object({ value, replayed: z.boolean() });
export const successResponseSchema = <T extends z.ZodType>(data: T) => z.object({ ok: z.literal(true), data });
export const errorResponseSchema = z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string(), details: z.record(z.string(), z.unknown()).optional() }) });
export const responseSchema = <T extends z.ZodType>(data: T) => z.discriminatedUnion("ok", [successResponseSchema(data), errorResponseSchema]);
export const investmentPositionHistoryResponseSchema = responseSchema(investmentPositionHistorySchema);
export const createdIdResponseSchemaEnvelope = responseSchema(createdIdResponseSchema);
export const institutionsResponseSchema = responseSchema(z.array(institutionSchema));
export const accountsResponseSchema = responseSchema(z.array(accountWithBalanceSchema));
export const categoriesResponseSchema = responseSchema(z.array(categorySchema));
export const dashboardPreferencesResponseSchema = responseSchema(dashboardPreferencesSchema);
export const transactionsResponseSchema = responseSchema(z.array(transactionResponseSchema));
export const monthlyReportResponseSchema = responseSchema(monthlyReportSchema);
export const spendingReportResponseSchema = responseSchema(spendingReportSchema);
export const categoryReportResponseSchema = responseSchema(categoryReportSchema);
export const monthlySummaryResponseSchema = responseSchema(monthlySummarySchema);
export const monthlySeriesResponseSchema = responseSchema(monthlySeriesSchema);
export const reportTrendsResponseSchema = responseSchema(reportTrendsSchema);
export const dailySpendingResponseSchema = responseSchema(dailySpendingSchema);
export const statementForecastResponseSchema = responseSchema(statementForecastSchema);
export const workspaceReferencesSchema = z.object({
  accounts: z.array(accountWithBalanceSchema), categories: z.array(categorySchema), institutions: z.array(institutionSchema),
  transactions: z.array(transactionResponseSchema), statements: z.array(statementDetailSchema), forecasts: z.array(expenseForecastSchema),
});
export const workspaceReferencesResponseSchema = responseSchema(workspaceReferencesSchema);
export const dashboardReportResponseSchema = responseSchema(dashboardReportSchema);
export const reportDetailsResponseSchema = responseSchema(reportDetailsSchema);
export type ReportDetailsResponse = z.infer<typeof reportDetailsResponseSchema>;
/** Transactions with only what an analysis reads. */
export const compactTransactionsSchema = z.array(transactionResponseSchema.pick({
  id: true, kind: true, occurredOn: true, description: true, counterpartyName: true, notes: true, paymentMethod: true, investmentFlow: true,
  relatedTransactionId: true, reversalOfTransactionId: true, reversedByTransactionIds: true,
}).extend({
  entries: z.array(transactionResponseSchema.shape.entries.element.pick({ accountName: true, amountMinor: true })),
  allocations: z.array(transactionResponseSchema.shape.allocations.element.pick({ categoryName: true, amountMinor: true })),
}));
export const financialOverviewQuerySchema = reportQuerySchema.safeExtend({ cycleStartDay: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(financialCycleStartDaySchema).optional(), includeTransactions: z.enum(["true", "false"]).default("false").transform(value => value === "true") });
export const financialOverviewSchema = z.object({
  accounts: z.array(accountWithBalanceSchema.pick({ id: true, name: true, type: true, balanceMinor: true, availableCreditMinor: true, hasUnallocatedOpeningDebt: true })),
  summary: monthlySummarySchema, categories: categoryReportSchema.element.omit({ currency: true }).array(),
  series: monthlySummarySchema.omit({ investments: true }).array(),
  statements: z.array(statementDetailSchema.omit({ items: true, payments: true, currency: true, cycleStartOn: true })),
  forecasts: z.array(expenseForecastSchema.omit({ currency: true, createdAt: true, realizedTransactionId: true })),
  transactions: compactTransactionsSchema.optional(),
});
export const financialOverviewResponseSchema = responseSchema(financialOverviewSchema);
export const statementsResponseSchema = responseSchema(z.array(statementDetailSchema));
export const statementResponseSchema = responseSchema(statementDetailSchema);
export const transactionCreatedResponseSchema = responseSchema(persistedResultSchema(transactionResponseSchema));
export const creditPurchaseCreatedResponseSchema = responseSchema(persistedResultSchema(z.object({ transaction: transactionResponseSchema, plan: z.object({ id: idSchema, purchaseTransactionId: idSchema, totalAmountMinor: minorAmountSchema, installmentCount: z.number().int() }), items: z.array(statementItemResponseSchema) })));
export const statementPaymentCreatedResponseSchema = responseSchema(persistedResultSchema(z.object({ transaction: transactionResponseSchema, payment: statementPaymentResponseSchema })));
export const statementCloseResponseSchema = responseSchema(persistedResultSchema(cardStatementSchema));
export const expenseForecastResponseSchema = responseSchema(z.array(expenseForecastSchema));
export const expenseForecastCreatedResponseSchema = responseSchema(persistedResultSchema(expenseForecastSchema));
export const transactionCorrectionResponseSchema = responseSchema(persistedResultSchema(transactionResponseSchema));
export const transactionReversedResponseSchema = responseSchema(persistedResultSchema(z.object({ reversal: transactionResponseSchema, replacement: transactionResponseSchema.nullable() })));
export const automaticStatementCloseResultSchema = z.object({ closedCount: z.number().int().nonnegative(), checkedAt: z.iso.datetime() });

export const previewIncomeSchema = createIncomeSchema.extend({ operation: z.literal("income") });
export const previewExpenseSchema = createExpenseSchema.extend({ operation: z.literal("expense") });
export const previewTransferSchema = createTransferSchema.extend({ operation: z.literal("transfer") });
export const previewCreditPurchaseSchema = createCreditPurchaseSchema.extend({ operation: z.literal("credit_purchase") });
export const previewCashbackSchema = createCashbackSchema.extend({ operation: z.literal("cashback") });
export const previewRefundSchema = createRefundSchema.extend({ operation: z.literal("refund") });
export const previewStatementPaymentSchema = payStatementSchema.extend({ operation: z.literal("statement_payment") });
export const previewStatementAdjustmentSchema = createStatementAdjustmentSchema.extend({ operation: z.literal("statement_adjustment") });
export const previewTransactionSchema = z.discriminatedUnion("operation", [previewStatementAdjustmentSchema, previewIncomeSchema, previewExpenseSchema, previewTransferSchema, previewCreditPurchaseSchema, previewCashbackSchema, previewRefundSchema, previewStatementPaymentSchema]);
export const previewTransactionResponseSchema = z.object({
  operation: z.string(), kind: transactionKindSchema,
  entries: z.array(z.object({ accountId: idSchema, amountMinor: minorAmountSchema })),
  allocations: z.array(z.object({ categoryId: idSchema.nullable(), amountMinor: minorAmountSchema })),
  installments: z.array(z.object({ number: z.number().int().positive(), amountMinor: minorAmountSchema, closingOn: dateSchema, dueOn: dateSchema })).optional(),
  statementId: idSchema.optional(), statementPlan: z.object({ cycleStartOn: dateSchema, closingOn: dateSchema, dueOn: dateSchema }).optional(), remainingStatementMinor: derivedMinorAmountSchema.optional(),
});
export const previewTransactionResponseEnvelopeSchema = responseSchema(previewTransactionResponseSchema);

export const domainErrorCodeSchema = z.enum([
  "VALIDATION_ERROR", "NOT_FOUND", "CONFLICT", "IDEMPOTENCY_CONFLICT", "INSUFFICIENT_STATEMENT_BALANCE",
  "CURRENCY_MISMATCH", "INVALID_ACCOUNT_TYPE", "INVALID_CATEGORY", "INVALID_REFUND", "INVARIANT_VIOLATION",
]);
export const domainErrorSchema = z.object({ code: domainErrorCodeSchema, message: z.string(), details: z.record(z.string(), z.unknown()).optional() });
export const apiResultSchema = <T extends z.ZodType>(data: T) => z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data }), z.object({ ok: z.literal(false), error: domainErrorSchema }),
]);

export type Currency = z.infer<typeof currencySchema>;
export type AccountType = z.infer<typeof accountTypeSchema>;
export type CategoryType = z.infer<typeof categoryTypeSchema>;
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type TransactionKind = z.infer<typeof transactionKindSchema>;
export type DomainErrorCode = z.infer<typeof domainErrorCodeSchema>;
export type CreateIncomeInput = z.infer<typeof createIncomeSchema>;
export type CreateInstitutionInput = z.infer<typeof createInstitutionSchema>;
export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type CreateCreditPurchaseInput = z.infer<typeof createCreditPurchaseSchema>;
export type CreateCashbackInput = z.infer<typeof createCashbackSchema>;
export type CreateRefundInput = z.infer<typeof createRefundSchema>;
export type CreateExpenseForecastInput = z.infer<typeof createExpenseForecastSchema>;
export type RealizeExpenseForecastInput = z.infer<typeof realizeExpenseForecastSchema>;
export type CorrectTransactionInput = z.infer<typeof correctTransactionSchema>;
export type ReverseTransactionInput = z.infer<typeof reverseTransactionSchema>;
export type TransactionAuditContext = z.infer<typeof transactionAuditContextSchema>;
export type CreateStatementInput = z.infer<typeof createStatementSchema>;
export type PayStatementInput = z.infer<typeof payStatementSchema>;
export type PreviewTransactionInput = z.infer<typeof previewTransactionSchema>;
export type PreviewTransactionOutput = z.infer<typeof previewTransactionResponseSchema>;
export type AccountWithBalance = z.infer<typeof accountWithBalanceSchema>;
export type TransactionResponse = z.infer<typeof transactionResponseSchema>;
export type StatementDetail = z.infer<typeof statementDetailSchema>;
export type InstitutionResponse = z.infer<typeof institutionSchema>;
export type AccountResponse = z.infer<typeof accountWithBalanceSchema>;
export type CategoryResponse = z.infer<typeof categorySchema>;
export type MonthlyReport = z.infer<typeof monthlyReportSchema>;
export type CategoryReport = z.infer<typeof categoryReportSchema>[number];
export type MonthlySummary = z.infer<typeof monthlySummarySchema>;
export type StatementForecast = z.infer<typeof statementForecastSchema>;

export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{2,63}$/, "Informe um usuário válido.");
export const loginSchema = z.object({ username: usernameSchema, password: z.string().min(1).max(1024) });
export const authSessionSchema = z.object({ authenticated: z.boolean(), csrfToken: z.string().nullable(), user: z.object({ id: idSchema, username: usernameSchema }).nullable() });

export * from "./pluggy.ts";

export const pluggyReviewActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), transactionId: idSchema }).strict(),
  z.object({ action: z.literal("reject") }).strict(),
  z.object({ action: z.literal("defer") }).strict(),
  z.object({
    action: z.literal("create"),
    /** Similar entries the user saw and states are other movements. Any other match still blocks the creation. */
    separateFrom: z.array(idSchema).min(1).max(300).optional(),
    operation: z.discriminatedUnion("operation", [
      previewIncomeSchema.omit({ source: true, reviewStatus: true }).strict(),
      previewExpenseSchema.omit({ source: true, reviewStatus: true }).strict(),
      previewCreditPurchaseSchema.omit({ source: true, reviewStatus: true }).extend({ installmentCount: z.literal(1) }).strict(),
    ]),
  }).strict(),
  z.object({ action: z.literal("correct"), operation: correctTransactionSchema.strict() }).strict(),
  /** Refunds what is left of a card entry that does not match the bank. A card purchase cannot be corrected or cancelled. */
  z.object({ action: z.literal("refund"), transactionId: idSchema }).strict(),
  z.object({ action: z.literal("replace"), operation: reverseTransactionSchema.strict() }).strict(),
]);

export const pluggyReviewPreviewInputSchema = z.object({
  observationId: idSchema,
  observationVersion: z.number().int().positive(),
  decision: pluggyReviewActionSchema,
}).strict();

export const pluggyReviewPreviewSchema = pluggyReviewPreviewInputSchema.extend({
  previewId: idSchema,
  expiresAt: z.iso.datetime(),
  impact: previewTransactionResponseSchema.nullable(),
}).strict();
