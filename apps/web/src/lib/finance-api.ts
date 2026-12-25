import { z } from "zod";
import {
  assetCatalogSchema, assetInputSchema, lotBookSchema, lotCommandSchema, lotEffectSchema, reserveSettingsSchema, reclassifyPositionSchema,
  investmentPositionHistoryResponseSchema, investmentPositionInputSchema, investmentPositionQuerySchema,
  correctOpeningBalanceSchema, accountsResponseSchema, categoriesResponseSchema, creditCardSettingsSchema, createAccountSchema, createCashbackSchema, domainErrorCodeSchema,
  createCategorySchema, createCreditPurchaseSchema, createExpenseForecastSchema, createExpenseSchema, createIncomeSchema,
  createInstitutionSchema, createRefundSchema, createTransferSchema, createdIdResponseSchemaEnvelope,
  creditPurchaseCreatedResponseSchema, institutionsResponseSchema, monthlySummaryResponseSchema, monthlySeriesResponseSchema, categoryReportResponseSchema,
  dailySpendingResponseSchema, reportTrendsQuerySchema, reportTrendsResponseSchema,
  correctTransactionSchema, expenseForecastCreatedResponseSchema, expenseForecastResponseSchema, expenseForecastSchema,
  allocateOpeningDebtSchema, createStatementAdjustmentSchema, payStatementSchema, previewTransactionResponseEnvelopeSchema, previewTransactionSchema, realizeExpenseForecastSchema, responseSchema,
  financialCycleStartDaySchema, reportQuerySchema, spendingReportQuerySchema, spendingReportResponseSchema, reverseTransactionSchema, persistedResultSchema, statementCloseResponseSchema, statementPaymentCreatedResponseSchema,
  statementsResponseSchema, transactionCorrectionResponseSchema, transactionCreatedResponseSchema, transactionReversedResponseSchema, transactionHistoryQuerySchema, transactionResponseSchema, transactionsResponseSchema,
  dashboardReportQuerySchema, dashboardReportResponseSchema, financialOverviewQuerySchema, financialOverviewResponseSchema, reportDetailsQuerySchema, reportDetailsResponseSchema, workspaceQuerySchema, workspaceReferencesResponseSchema,
} from "@finance/contracts";
import type { PreviewTransactionInput } from "@finance/contracts";
import type { FinanceService } from "@finance/domain";
import { apiError, domainErrorResponse } from "./api-errors";

const uuidSchema = z.uuid();
const closeStatementSchema = z.object({ statementId: uuidSchema });
const cancelExpenseForecastSchema = z.object({});
const expenseForecastMutationResponseSchema = responseSchema(persistedResultSchema(expenseForecastSchema));
const expenseForecastRealizedResponseSchema = responseSchema(persistedResultSchema(z.object({
  forecast: expenseForecastSchema, transaction: transactionResponseSchema,
})));
const serialize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === "bigint" ? item.toString() : item));
const json = (data: unknown, status = 200, responseSchema?: z.ZodType) => {
  const envelope = { ok: true, data: serialize(data) };
  return Response.json(responseSchema ? responseSchema.parse(envelope) : envelope, { status });
};

export async function financeQuery(service: FinanceService, route: string, url: URL) {
  try {
    if (route === "investments/assets") return json(await service.investmentAssets(), 200, responseSchema(assetCatalogSchema));
    if (route === "investments/lots") {
      const query = investmentPositionQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) return validationError(query.error);
      return json(await service.investmentLots(query.data.accountId), 200, responseSchema(lotBookSchema));
    }
    if (route === "investments/positions") {
      const parsed = investmentPositionQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.investmentPositionHistory(parsed.data.accountId), 200, investmentPositionHistoryResponseSchema);
    }
    if (route === "workspace") {
      const parsed = workspaceQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      const { from, to, statementsTo = to, includeTransactions, latestTransactions } = parsed.data;
      return json(await service.workspaceReferences({
        transactions: latestTransactions !== undefined ? { latest: latestTransactions } : includeTransactions ? { from, to } : undefined,
        statements: { from, to: statementsTo, includePending: true, includeOpeningDebtTargets: true }, forecasts: { from, to },
      }), 200, workspaceReferencesResponseSchema);
    }
    if (route === "overview") {
      const query = financialOverviewQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) return validationError(query.error);
      const { from, to, includeTransactions, cycleStartDay } = query.data;
      return json(await service.financialOverview(from, to, { includeTransactions, cycleStartDay }), 200, financialOverviewResponseSchema);
    }
    if (route === "institutions") return json(await service.listInstitutions(), 200, institutionsResponseSchema);
    if (route === "accounts") {
      return json(await service.listAccounts(), 200, accountsResponseSchema);
    }
    if (route === "cards/settings") {
      const accountId = uuidSchema.safeParse(url.searchParams.get("accountId"));
      if (!accountId.success) return apiError("VALIDATION_ERROR", "Informe accountId válido.", 400);
      return json(await service.cardSettings(accountId.data), 200, responseSchema(creditCardSettingsSchema));
    }
    if (route === "categories") return json(await service.listCategories(), 200, categoriesResponseSchema);
    if (route === "transactions") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      const filter = transactionHistoryQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!filter.success) return validationError(filter.error);
      return json(await service.transactionHistory(dates.from, dates.to, filter.data), 200, transactionsResponseSchema);
    }
    if (route === "expense-forecasts") {
      const parsed = reportQuerySchema.safeExtend({ includePending: z.enum(["true", "false"]).default("false") }).safeParse({
        includePending: url.searchParams.get("includePending") ?? undefined,
        from: url.searchParams.get("from"), to: url.searchParams.get("to"),
        ...(url.searchParams.has("currency") ? { currency: url.searchParams.get("currency") } : {}),
      });
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.listExpenseForecasts(parsed.data.from, parsed.data.to, parsed.data.currency, parsed.data.includePending === "true"), 200, expenseForecastResponseSchema);
    }
    if (route === "statements") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      const includePending = z.enum(["true", "false"]).safeParse(url.searchParams.get("includePending") ?? "false");
      if (!includePending.success) return validationError(includePending.error);
      const includeOpeningDebtTargets = z.enum(["true", "false"]).safeParse(url.searchParams.get("includeOpeningDebtTargets") ?? "false");
      if (!includeOpeningDebtTargets.success) return validationError(includeOpeningDebtTargets.error);
      const statements = await service.statementDetails({ from: dates.from, to: dates.to, includePending: includePending.data === "true", includeOpeningDebtTargets: includeOpeningDebtTargets.data === "true" });
      return json(statements, 200, statementsResponseSchema);
    }
    if (route === "reports/spending") {
      const parsed = spendingReportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      const { from, to, accountId } = parsed.data;
      return json(await service.spendingReport(from, to, accountId), 200, spendingReportResponseSchema);
    }
    if (route === "reports/categories") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      return json(await service.categoryReport(dates.from, dates.to), 200, categoryReportResponseSchema);
    }
    if (route === "reports/dashboard") {
      const parsed = dashboardReportQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.dashboardReport(parsed.data), 200, dashboardReportResponseSchema);
    }
    if (route === "reports/details") {
      const parsed = reportDetailsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      const { from, to, trendsFrom, previousFrom, previousTo } = parsed.data;
      return json(await service.reportDetails({ from, to, trendsFrom, ...(previousFrom && previousTo ? { previous: { from: previousFrom, to: previousTo } } : {}) }), 200, reportDetailsResponseSchema);
    }
    if (route === "reports/trends") {
      const parsed = reportTrendsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.reportTrends(parsed.data.from, parsed.data.to), 200, reportTrendsResponseSchema);
    }
    if (route === "reports/daily-spending") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      return json(await service.dailySpending(dates.from, dates.to), 200, dailySpendingResponseSchema);
    }
    if (route === "reports/monthly-series") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      const cycleStartDay = url.searchParams.get("cycleStartDay");
      if (cycleStartDay === null) return json(await service.monthlySeries(dates.from, dates.to), 200, monthlySeriesResponseSchema);
      const parsed = financialCycleStartDaySchema.safeParse(Number(cycleStartDay));
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.monthlySeries(dates.from, dates.to, parsed.data), 200, monthlySeriesResponseSchema);
    }
    if (route === "reports/summary") {
      const dates = parsePeriod(url);
      if (!dates.success) return dates.response;
      return json(await service.monthlySummary(dates.from, dates.to), 200, monthlySummaryResponseSchema);
    }
    return apiError("NOT_FOUND", "Rota da API não encontrada.", 404);
  } catch (error) { return handleError(error); }
}

export async function financeMutation(service: FinanceService, route: string, raw: unknown, headers: Headers, client: "web" | "mcp", guard?: <T>(input: PreviewTransactionInput, key: string | undefined, execute: (service: FinanceService) => Promise<T>) => Promise<T>, onError?: (error: unknown) => Response | undefined) {
  try {
    if (route === "transactions/preview") {
      const parsed = previewTransactionSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json(await (guard ? guard(parsed.data, undefined, guarded => guarded.previewTransaction(parsed.data)) : service.previewTransaction(parsed.data)), 200, previewTransactionResponseEnvelopeSchema);
    }

    if (route === "investments/lots/preview") {
      const parsed = lotCommandSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.previewLot(parsed.data), 200, responseSchema(lotEffectSchema));
    }
    const key = headers.get("idempotency-key")?.trim();
    if (!key || key.length > 200) return apiError("IDEMPOTENCY_KEY_REQUIRED", "Envie uma chave Idempotency-Key (até 200 caracteres).", 400);

    if (route === "investments/assets") {
      const parsed = assetInputSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.createInvestmentAsset(parsed.data, key, client === "mcp" ? "hermes" : "manual") }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "investments/lots") {
      const parsed = lotCommandSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.recordLot(parsed.data, key, client === "mcp" ? "hermes" : "manual") }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "investments/positions/reclassify") {
      const parsed = reclassifyPositionSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.reclassifyInvestmentPosition(parsed.data, key, client === "mcp" ? "hermes" : "manual") }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "investments/reserve") {
      const parsed = reserveSettingsSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.configureReserve(parsed.data, key, client === "mcp" ? "hermes" : "manual") }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "investments/positions") {
      const parsed = investmentPositionInputSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.recordInvestmentPosition(parsed.data, key, client === "mcp" ? "hermes" : "manual") }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "institutions") {
      const parsed = createInstitutionSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.createInstitution(parsed.data, key) }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "accounts/opening-balance") {
      const parsed = correctOpeningBalanceSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.correctOpeningBalance(parsed.data, key) }, 200, createdIdResponseSchemaEnvelope);
    }
    if (route === "accounts") {
      const parsed = createAccountSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const { cardSettings, ...account } = parsed.data;
      const id = await service.createAccount({
        ...account,
        openingBalanceMinor: BigInt(account.openingBalanceMinor),
        ...(cardSettings ? { cardSettings: { ...cardSettings, creditLimitMinor: cardSettings.creditLimitMinor === null ? null : BigInt(cardSettings.creditLimitMinor) } } : {}),
      }, key, client === "mcp" ? "hermes" : "manual");
      return json({ id }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "categories") {
      const parsed = createCategorySchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.createCategory(parsed.data, key) }, 201, createdIdResponseSchemaEnvelope);
    }
    if (route === "cards/configuration") {
      const parsed = creditCardSettingsSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      await service.configureCard({ ...parsed.data, creditLimitMinor: parsed.data.creditLimitMinor === null ? null : BigInt(parsed.data.creditLimitMinor) }, key);
      return json(parsed.data, 200, responseSchema(creditCardSettingsSchema));
    }
    if (route === "transactions/income") {
      const parsed = createIncomeSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult((guard ? guard({ ...parsed.data, operation: "income" }, key, guarded => guarded.createIncome(parsed.data, key)) : service.createIncome(parsed.data, key)), service, 201);
    }
    if (route === "transactions/expense") {
      const parsed = createExpenseSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult((guard ? guard({ ...parsed.data, operation: "expense" }, key, guarded => guarded.createExpense(parsed.data, key)) : service.createExpense(parsed.data, key)), service, 201);
    }
    if (route === "transactions/transfer") {
      const parsed = createTransferSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult(service.createTransfer(parsed.data, key), service, 201);
    }
    if (route === "transactions/credit-purchase") {
      const parsed = createCreditPurchaseSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const result = await (guard ? guard({ ...parsed.data, operation: "credit_purchase" }, key, guarded => guarded.createCreditPurchase(parsed.data, key)) : service.createCreditPurchase(parsed.data, key));
      const transaction = (await service.transactionsById([result.value.transaction.id]))[0];
      if (!transaction) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar a compra registrada.", 500);
      return json({ value: { ...result.value, transaction }, replayed: result.replayed }, 201, creditPurchaseCreatedResponseSchema);
    }
    if (route === "transactions/cashback") {
      const parsed = createCashbackSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult(service.createCashback(parsed.data, key), service, 201);
    }
    if (route === "transactions/refund") {
      const parsed = createRefundSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult(service.createRefund(parsed.data, key), service, 201);
    }
    if (route === "statements/opening-debt") {
      const parsed = allocateOpeningDebtSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json({ id: await service.allocateOpeningDebt(parsed.data, key) }, 200, createdIdResponseSchemaEnvelope);
    }
    if (route === "statements/adjustment") {
      const parsed = createStatementAdjustmentSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return await transactionResult(service.createStatementAdjustment(parsed.data, key), service, 201);
    }
    if (route === "statements/payment") {
      const parsed = payStatementSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const result = await service.payStatement(parsed.data, key);
      const transaction = (await service.transactionsById([result.value.transaction.id]))[0];
      if (!transaction) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar o pagamento registrado.", 500);
      return json({ value: { transaction, payment: result.value.payment }, replayed: result.replayed }, 201, statementPaymentCreatedResponseSchema);
    }
    if (route === "statements/close") {
      const parsed = closeStatementSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const result = await service.closeStatement(parsed.data.statementId, key);
      return json(result, 200, statementCloseResponseSchema);
    }
    if (route === "expense-forecasts") {
      const parsed = createExpenseForecastSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      return json(await service.createExpenseForecast(parsed.data, key), 201, expenseForecastCreatedResponseSchema);
    }
    const forecastAction = /^expense-forecasts\/([^/]+)\/(realize|cancel)$/.exec(route);
    if (forecastAction) {
      const id = uuidSchema.safeParse(forecastAction[1]);
      if (!id.success) return apiError("VALIDATION_ERROR", "Informe um identificador de previsão válido.", 400);
      if (forecastAction[2] === "cancel") {
        if (!cancelExpenseForecastSchema.safeParse(raw).success) return apiError("VALIDATION_ERROR", "Corpo de cancelamento inválido.", 400);
        return json(await service.cancelExpenseForecast(id.data, key), 200, expenseForecastMutationResponseSchema);
      }
      const parsed = realizeExpenseForecastSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const result = await service.realizeExpenseForecast(id.data, parsed.data, key);
      const transaction = (await service.transactionsById([result.value.transaction.id]))[0];
      if (!transaction) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar a despesa realizada.", 500);
      return json({ value: { forecast: result.value.forecast, transaction }, replayed: result.replayed }, 201, expenseForecastRealizedResponseSchema);
    }
    if (route === "transactions/correct") {
      const parsed = correctTransactionSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const audit = { actor: client === "mcp" ? "hermes" : "local-user", source: client === "mcp" ? "hermes" as const : "manual" as const };
      const result = await service.correctTransaction(parsed.data, key, audit);
      const transaction = (await service.transactionsById([parsed.data.transactionId]))[0];
      if (!transaction) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar o lançamento corrigido.", 500);
      return json({ value: transaction, replayed: result.replayed }, 200, transactionCorrectionResponseSchema);
    }
    if (route === "transactions/reverse") {
      const parsed = reverseTransactionSchema.safeParse(raw);
      if (!parsed.success) return validationError(parsed.error);
      const audit = { actor: client === "mcp" ? "hermes" : "local-user", source: client === "mcp" ? "hermes" as const : "manual" as const };
      const result = await service.reverseTransaction(parsed.data, key, audit);
      const history = await service.transactionsById([result.value.reversal.id, ...(result.value.replacement ? [result.value.replacement.id] : [])]);
      const reversal = history.find(item => item.id === result.value.reversal.id);
      const replacement = result.value.replacement ? history.find(item => item.id === result.value.replacement!.id) ?? null : null;
      if (!reversal || (result.value.replacement && !replacement)) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar a reversão ou sua substituição.", 500);
      return json({ value: { reversal, replacement }, replayed: result.replayed }, 201, transactionReversedResponseSchema);
    }
    return apiError("NOT_FOUND", "Rota da API não encontrada.", 404);
  } catch (error) { return onError?.(error) ?? handleError(error); }
}

async function transactionResult(operation: Promise<{ value: { id: string }; replayed: boolean }>, service: FinanceService, status: number) {
  const result = await operation;
  const transaction = (await service.transactionsById([result.value.id]))[0];
  if (!transaction) return apiError("INVARIANT_VIOLATION", "Não foi possível recuperar a movimentação registrada.", 500);
  return json({ value: transaction, replayed: result.replayed }, status, transactionCreatedResponseSchema);
}

function parsePeriod(url: URL): { success: true; from: string; to: string } | { success: false; response: Response } {
  const parsed = reportQuerySchema.safeParse({ from: url.searchParams.get("from"), to: url.searchParams.get("to") });
  return parsed.success ? { success: true, from: parsed.data.from, to: parsed.data.to } : { success: false, response: apiError("VALIDATION_ERROR", "Informe um período válido com from e to.", 400) };
}

function validationError(error: z.ZodError) {
  return Response.json({ ok: false, error: { code: "VALIDATION_ERROR", message: "Confira os campos informados.", details: error.flatten() } }, { status: 400 });
}

function handleError(error: unknown) {
  if (error && typeof error === "object") {
    const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
    const code = domainErrorCodeSchema.safeParse(candidate.code);
    if (code.success && typeof candidate.message === "string") {
      const status = code.data === "NOT_FOUND" ? 404 : code.data === "CONFLICT" || code.data === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
      const details = candidate.details && typeof candidate.details === "object" && !Array.isArray(candidate.details) ? candidate.details : undefined;
      return Response.json({ ok: false, error: { code: code.data, message: candidate.message, ...(details ? { details } : {}) } }, { status });
    }
  }
  return domainErrorResponse(error);
}
