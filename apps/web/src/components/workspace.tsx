"use client";

import { WorkspaceLoadAlert, type LoadError } from "./workspace-load-alert";
import { useWorkspaceClient } from "./workspace-client";

import Link from "next/link";
import { ArrowDownIcon, ArrowLeftIcon } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createdIdResponseSchemaEnvelope, dashboardPreferencesSchema, defaultDashboardPreferences, financialCycleAt, investmentCategorySchema, monthlySummaryResponseSchema, type CreateCategoryInput, type CategoryReport, type DashboardPreferences } from "@finance/contracts";
import { addedTransactionIds, type TransactionSnapshot } from "./transaction-updates";
import { CategoryCreationContext } from "./category-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { ListSkeleton } from "./workspace-skeleton";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "./app-shell";
import { recentMonths } from "./finance-chart-data";
import { DashboardOverview, DashboardPeriodSelect } from "./dashboard-overview";
import { PluggySettingsPanel } from "./pluggy-settings";
import { PluggyDashboard } from "./pluggy-dashboard";
import { PluggyReview } from "./pluggy-review";
import { useWorkspacePluggy } from "./workspace-pluggy";
import { FinancialCycleSettings } from "./financial-cycle-settings";
import { InvestmentAccountFilter, InvestmentOverview } from "./investment-overview";
import { readCategoryAllocations } from "./transaction-form-data";
import type { DateRange } from "./date-range-select";
import { TransactionList } from "./transaction-list";
import { SpendingBreakdown } from "./spending-breakdown";
import { ReportsDashboard } from "./reports-dashboard";
import { ReportCommitments } from "./report-commitments";
import { ActionDialog, type PluggyDuplicateMatch } from "./action-dialog";
import { settingsActions, actionLabels, canPayStatement, openingDebtCards, statementStatusLabel, type Section, type Action, type AccountOption, type CategoryOption, type TransactionOption, type ExpenseForecastOption, type StatementOption, type References, type ReportData } from "./workspace-types";
import { useRouter } from "next/navigation";
import { financialReportPeriod, formatCurrencyMinor, formatDate, formatMinor, parseMajorToMinor, todayCivil, reportPeriod, type ReportRange } from "./finance-format";

const titles: Record<Section, { title: string; intro: string }> = {
  settings: { title: "Configurações", intro: "Gerencie instituições, contas, cartões e categorias da plataforma." },
  overview: { title: "Visão geral", intro: "" },
  accounts: { title: "Contas", intro: "Instituições e contas que fazem parte da sua vida financeira." },
  investments: { title: "Investimentos", intro: "" },
  cards: { title: "Cartões", intro: "Acompanhe os saldos e limites disponíveis dos seus cartões." },
  entries: { title: "Transações", intro: "" },
  statements: { title: "Faturas", intro: "" },
  reports: { title: "Relatórios", intro: "" },
};

function transactionKindLabel(kind: string) {
  switch (kind) {
    case "income": return "Receita";
    case "expense": return "Despesa";
    case "investment": return "Investimento";
    case "transfer": return "Transferência";
    case "refund": return "Estorno";
    case "adjustment": return "Ajuste";
    default: return kind;
  }
}

class AccessDeniedError extends Error {}

export function Workspace({ section, accountId, openNew = false }: { section: Section; accountId?: string; openNew?: boolean }) {
  const { request, subscribe, exit } = useWorkspaceClient();
  const router = useRouter();
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [csrf, setCsrf] = useState("");
  const [form, setForm] = useState<Action | null>(openNew ? "expense" : null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [investmentId, setInvestmentId] = useState("");
  const [range, setRange] = useState<ReportRange>("month");
  const [homeRange, setHomeRange] = useState<ReportRange>("month");
  const [preferences, setPreferences] = useState(defaultDashboardPreferences);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [slideMode, setSlideMode] = useState(false);
  const cycleStartDay = section === "overview" && preferences.periodMode === "financial" ? preferences.cycleStartDay : undefined;
  const reportRange = section === "overview" ? homeRange : range;
  const { from: reportFrom, to: reportTo } = cycleStartDay === undefined
    ? reportPeriod(reportRange) : financialReportPeriod(reportRange, cycleStartDay);
  const pluggy = useWorkspacePluggy({
    authenticated, overview: section === "overview", settingsPage: section === "settings", from: reportFrom, to: reportTo, csrf,
  });
  const { showingPluggy } = pluggy;
  const reportScope = `${reportFrom}:${reportTo}:${cycleStartDay ?? "calendar"}`;
  const [references, setReferences] = useState<References>({ accounts: [], categories: [], transactions: [], statements: [], institutions: [] });
  const [spendingRange, setSpendingRange] = useState<ReportRange>("month");
  const [statementRange, setStatementRange] = useState<ReportRange | DateRange>("month");
  const [entryRange, setEntryRange] = useState<ReportRange | DateRange>("month");
  const historyPeriod = useMemo(() => {
    const selection = section === "entries" ? entryRange : section === "statements" ? statementRange : "month";
    return typeof selection === "string" ? reportPeriod(selection) : selection;
  }, [entryRange, section, statementRange]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState<LoadError>(null);
  const [loadedHistoryScope, setLoadedHistoryScope] = useState("");
  const historyScope = `${section}:${historyPeriod.from}:${historyPeriod.to}`;
  const [hasData, setHasData] = useState(false);
  const [newTransactionIds, setNewTransactionIds] = useState<string[]>([]);
  const previousTransactions = useRef<TransactionSnapshot | null>(null);
  const [report, setReport] = useState<{ range: string; data: ReportData } | null>(null);
  const [reportError, setReportError] = useState<LoadError>(null);
  const [reportLoading, setReportLoading] = useState(true);
  const [reportReload, setReportReload] = useState(0);
  const [analytics, setAnalytics] = useState<{ range: string; series: ReportData[]; categories: CategoryReport[] } | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<LoadError>(null);
  const [lastDashboard, setLastDashboard] = useState<{
    report: ReportData;
    analytics: NonNullable<typeof analytics>;
    financial: boolean;
  } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [pendingRequest, setPendingRequest] = useState<{ signature: string; key: string } | null>(null);
  const [duplicate, setDuplicate] = useState<{
    signature: string; token: string; matches: PluggyDuplicateMatch[]; confirmed: boolean;
  } | null>(null);
  const [pluggyReviewId, setPluggyReviewId] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<{ signature: string; data: Record<string, unknown> } | null>(null);
  const [forecasts, setForecasts] = useState<ExpenseForecastOption[]>([]);
  const [initialStatementId, setInitialStatementId] = useState<string>();
  const [selectedTransaction, setSelectedTransaction] = useState<TransactionOption | null>(null);
  const [selectedForecast, setSelectedForecast] = useState<ExpenseForecastOption | null>(null);
  const [pendingReverseReview, setPendingReverseReview] = useState<{ signature: string; reason: string; replacement: Record<string, unknown> | null } | null>(null);

  useEffect(() => {
    setMessage("");
    setDuplicate(null);
    setPluggyReviewId(section === "settings" ? new URLSearchParams(window.location.search).get("pluggyReview") : null);
    setNewTransactionIds([]);
    setForm(null);
    setPendingPreview(null); setPendingReverseReview(null); setSelectedTransaction(null); setSelectedForecast(null); setInitialStatementId(undefined);
  }, [section]);

  useEffect(() => {
    if (openNew) setForm("expense");
  }, [openNew]);

  useEffect(() => {
    request("/api/auth/session", { cache: "no-store" }).then(response => response.json()).then(result => {
      const saved = dashboardPreferencesSchema.safeParse(result.data.dashboardPreferences);
      if (saved.success) {
        setPreferences(saved.data);
        setHomeRange("month");
      }
      setAuthenticated(result.data.authenticated); setCsrf(result.data.csrfToken ?? "");
      if (!result.data.authenticated) router.replace("/login");
    }).catch(() => { setAuthenticated(false); router.replace("/login"); });
  }, [router]);

  useEffect(() => {
    if (!authenticated) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setReloadToken(value => value + 1), 150);
    };
    const unsubscribe = subscribe(refresh);
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) clearTimeout(timer);
    };
  }, [authenticated, subscribe]);

  useEffect(() => {
    if (!newTransactionIds.length) return;
    const timer = setTimeout(() => setNewTransactionIds([]), 300);
    return () => clearTimeout(timer);
  }, [newTransactionIds]);

  useEffect(() => {
    if (!authenticated || showingPluggy) return;
    let cancelled = false;
    setDataLoading(true); setDataError(null);
    const today = todayCivil();
    const year = Number(today.slice(0, 4));
    const statementFrom = historyPeriod.from;
    const statementTo = section === "statements" ? historyPeriod.to : `${year + 2}-12-31`;
    const transactionFrom = section === "entries" ? historyPeriod.from : "0001-01-01";
    const transactionTo = section === "entries" ? historyPeriod.to : today;
    const forecastFrom = historyPeriod.from;
    const forecastTo = historyPeriod.to;
    Promise.all([
      request("/api/v1/accounts", { cache: "no-store" }), request("/api/v1/categories", { cache: "no-store" }),
      request(`/api/v1/transactions?from=${transactionFrom}&to=${transactionTo}`, { cache: "no-store" }),
      request(`/api/v1/statements?from=${statementFrom}&to=${statementTo}&includePending=true&includeOpeningDebtTargets=true`, { cache: "no-store" }),
      request("/api/v1/institutions", { cache: "no-store" }),
      request(`/api/v1/expense-forecasts?from=${forecastFrom}&to=${forecastTo}&includePending=true`, { cache: "no-store" }),
    ]).then(async ([accounts, categories, transactions, statements, institutions, expenseForecasts]) => {
      if ([accounts, categories, transactions, statements, institutions, expenseForecasts].some(response => response.status === 401)) { router.replace("/login"); return; }
      if ([accounts, categories, transactions, statements, institutions, expenseForecasts].some(response => response.status === 403)) throw new AccessDeniedError();
      if (!accounts.ok || !categories.ok || !transactions.ok || !statements.ok || !institutions.ok || !expenseForecasts.ok) throw new Error();
      if (cancelled) return;
      const responses = await Promise.all([accounts.json(), categories.json(), transactions.json(), statements.json(), institutions.json(), expenseForecasts.json()]);
      const scope = `${section}:${historyPeriod.from}:${historyPeriod.to}`;
      const snapshot = { ids: new Set((responses[2].data as TransactionOption[]).map(row => row.id)), scope, token: reloadToken };
      setNewTransactionIds(addedTransactionIds(previousTransactions.current, snapshot));
      previousTransactions.current = snapshot;
      setLoadedHistoryScope(scope);
      setHasData(true);
      const statementRows = responses[3].data as StatementOption[];
      const isEmpty = (statement: StatementOption) => !statement.openingDebtMinor && statement.items?.length === 0 && statement.paidMinor === "0";
      setReferences({
        accounts: responses[0].data, categories: responses[1].data, transactions: responses[2].data, institutions: responses[4].data,
        statements: statementRows.filter(statement => !isEmpty(statement)),
        openingDebtTargets: statementRows.filter(isEmpty),
      });
      setForecasts(responses[5].data);
    }).catch(error => { if (!cancelled) setDataError(error instanceof AccessDeniedError ? "forbidden" : "failed"); })
      .finally(() => { if (!cancelled) setDataLoading(false); });
    return () => { cancelled = true; };
  }, [authenticated, reloadToken, router, historyPeriod, section, showingPluggy]);

  useEffect(() => {
    if (!authenticated || showingPluggy || (section !== "overview" && section !== "reports" && section !== "investments")) return;
    const controller = new AbortController();
    setReportLoading(true); setReportError(null);
    request(`/api/v1/reports/summary?from=${reportFrom}&to=${reportTo}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 401) { router.replace("/login"); return null; }
        if (response.status === 403) throw new AccessDeniedError();
        if (!response.ok) throw new Error();
        const result = monthlySummaryResponseSchema.parse(await response.json());
        if (!result.ok) throw new Error();
        return result.data;
      })
      .then(data => { if (!controller.signal.aborted && data) setReport({ range: reportScope, data }); })
      .catch(error => { if (!controller.signal.aborted) setReportError(error instanceof AccessDeniedError ? "forbidden" : "failed"); })
      .finally(() => { if (!controller.signal.aborted) setReportLoading(false); });
    return () => controller.abort();
  }, [authenticated, section, reportFrom, reportTo, reportScope, reloadToken, reportReload, router, showingPluggy]);

  useEffect(() => {
    if (!authenticated || showingPluggy || (section !== "overview" && section !== "reports")) return;
    const controller = new AbortController();
    const firstMonth = recentMonths(reportTo, reportRange === "year" ? 12 : 6)[0]!.from;
    const seriesFrom = cycleStartDay === undefined ? firstMonth : financialCycleAt(firstMonth, cycleStartDay).from;
    const cycleQuery = cycleStartDay === undefined ? "" : `&cycleStartDay=${cycleStartDay}`;
    const urls = [
      `/api/v1/reports/categories?from=${reportFrom}&to=${reportTo}`,
      `/api/v1/reports/monthly-series?from=${seriesFrom}&to=${reportTo}${cycleQuery}`,
    ];
    setAnalyticsLoading(true); setAnalyticsError(null);
    Promise.all(urls.map(url => request(url, { cache: "no-store", signal: controller.signal })))
      .then(async responses => {
        if (responses.some(response => response.status === 401)) { router.replace("/login"); return null; }
        if (responses.some(response => response.status === 403)) throw new AccessDeniedError();
        if (responses.some(response => !response.ok)) throw new Error();
        return Promise.all(responses.map(response => response.json()));
      })
      .then(results => {
        if (!controller.signal.aborted && results) setAnalytics({ range: reportScope, categories: results[0].data as CategoryReport[], series: results[1].data as ReportData[] });
      })
      .catch(error => { if (!controller.signal.aborted) setAnalyticsError(error instanceof AccessDeniedError ? "forbidden" : "failed"); })
      .finally(() => { if (!controller.signal.aborted) setAnalyticsLoading(false); });
    return () => controller.abort();
  }, [authenticated, section, reportRange, reportFrom, reportTo, reportScope, cycleStartDay, reloadToken, reportReload, router, showingPluggy]);

  const currentAnalytics = analytics?.range === reportScope ? analytics : null;
  const currentReport = report?.range === reportScope ? report.data : null;
  const financial = cycleStartDay !== undefined;
  const dashboardBlocked = reportError === "forbidden" || analyticsError === "forbidden";

  useEffect(() => {
    if (section !== "overview") return;
    if (dashboardBlocked) setLastDashboard(null);
    else if (currentReport && currentAnalytics) setLastDashboard({ report: currentReport, analytics: currentAnalytics, financial });
  }, [section, currentReport, currentAnalytics, financial, dashboardBlocked]);

  const dashboardFallback = section === "overview" && !(currentReport && currentAnalytics) && !dashboardBlocked ? lastDashboard : null;
  const dashboardReport = dashboardFallback?.report ?? currentReport;
  const dashboardAnalytics = dashboardFallback?.analytics ?? currentAnalytics;
  const dashboardStale = dashboardFallback && dashboardFallback.analytics.range !== reportScope;
  const dashboardPeriodStatus = reportError || analyticsError ? "Exibindo o período anterior" : "Atualizando período…";

  async function savePreferences(update: Partial<DashboardPreferences>) {
    setSavingPreferences(true);
    setMessage("");
    try {
      const response = await request("/api/auth/preferences", {
        method: "PATCH", headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify(update),
      });
      if (response.status === 401) { router.replace("/login"); return; }
      if (!response.ok) throw new Error("Could not save dashboard preferences");
      const result = dashboardPreferencesSchema.parse((await response.json()).data);
      setPreferences(result);
      if (result.periodMode !== preferences.periodMode) setHomeRange("month");
      if (update.cycleStartDay !== undefined) setMessage("Dia de início do ciclo salvo.");
    } catch {
      setMessage("Não foi possível salvar a preferência. Tente novamente.");
    } finally {
      setSavingPreferences(false);
    }
  }

  const selectedAccount = accountId ? references.accounts.find(account => account.id === accountId && account.type !== "credit_card") : undefined;
  const current = titles[section];
  const openTransactionAction = (action: "correct" | "reverse", transaction: TransactionOption) => { setSelectedTransaction(transaction); setSelectedForecast(null); setPendingReverseReview(null); setPendingPreview(null); setForm(action); };
  const openForecastAction = (action: "realizeForecast" | "cancelForecast", forecast: ExpenseForecastOption) => { setSelectedForecast(forecast); setSelectedTransaction(null); setPendingPreview(null); setForm(action); };
  const openStatementAction = (action: "close" | "payment", statementId?: string) => {
    setMessage("");
    setInitialStatementId(statementId);
    setForm(action);
  };
  const closeDialog = useCallback((returnToEntries = true) => { setForm(null); setMessage(""); setDuplicate(null); setPendingPreview(null); setPendingReverseReview(null); setSelectedTransaction(null); setSelectedForecast(null); setInitialStatementId(undefined); if (openNew && returnToEntries) router.replace("/entries"); }, [openNew, router]);

  async function createInlineCategory(input: CreateCategoryInput, key: string): Promise<CategoryOption> {
    const response = await request("/api/v1/categories", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": key }, body: JSON.stringify(input) });
    if (!response.ok) throw new Error("Category creation failed");
    const result = createdIdResponseSchemaEnvelope.parse(await response.json());
    if (!result.ok) throw new Error("Category creation failed");
    const category = { ...input, id: result.data.id, isArchived: false };
    setReferences(current => ({ ...current, categories: [...current.categories.filter(item => item.id !== category.id), category] }));
    setPendingPreview(null);
    return category;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!form) return;
    setBusy(true); setMessage("");
    const formData = new FormData(event.currentTarget);
    const entries = Object.fromEntries(formData.entries());
    const body: Record<string, unknown> = { ...entries };
    for (const key of ["amountMinor", "totalAmountMinor", "openingBalanceMinor", "creditLimitMinor"]) {
      const value = body[key];
      if (typeof value === "string" && value) {
        const minor = parseMajorToMinor(value);
        if (minor === null) { setBusy(false); setMessage("Use um valor válido, com até duas casas decimais e sem separador de milhar."); return; }
        body[key] = minor;
      } else if (key === "creditLimitMinor" && value === "") body[key] = null;
    }
    if (form === "account" && body.type === "investment") {
      const openingInvestments: Record<string, string> = {};
      const openingReserveByCategory: Record<string, string> = {};
      const purpose = body.openingPurpose;
      delete body.openingPurpose;
      for (const category of investmentCategorySchema.options) {
        const field = `${category}Minor`;
        const value = formData.get(field);
        delete body[field];
        const reserved = String(formData.get(`reserved-${category}`) ?? "").trim();
        delete body[`reserved-${category}`];
        if (purpose === "split" && reserved) {
          const minor = parseMajorToMinor(reserved);
          if (minor === null || BigInt(minor) < 0n || ((typeof value !== "string" || !value.trim()) && BigInt(minor) > 0n)) {
            setBusy(false); setMessage("Confira o total aplicado e o valor da reserva em cada classe."); return;
          }
          if (BigInt(minor) > 0n) openingReserveByCategory[category] = minor;
        }
        if (typeof value !== "string" || !value.trim()) continue;
        const amount = parseMajorToMinor(value);
        if (amount === null || BigInt(amount) <= 0n) {
          setBusy(false);
          setMessage("Informe valores aplicados positivos, com até duas casas decimais.");
          return;
        }
        openingInvestments[category] = amount;
        if (purpose === "reserve") openingReserveByCategory[category] = amount;
      }
      if (Object.keys(openingInvestments).length) body.openingInvestments = openingInvestments;
      if (Object.keys(openingReserveByCategory).length) body.openingReserveByCategory = openingReserveByCategory;
    }
    const needsAllocations = form === "expense" || form === "purchase"
      || (form === "correct" && formData.get("replaceCategories") === "on")
      || (form === "reverse" && formData.get("replacementKind") === "expense");
    const allocations = needsAllocations ? readCategoryAllocations(formData, form === "expense" || form === "purchase") : null;
    if (needsAllocations && !allocations) { setBusy(false); setMessage("Informe valores positivos para cada categoria."); return; }
    if (form === "expense" || form === "purchase") body.allocations = allocations;
    if (form === "correct") {
      const metadata = Object.fromEntries(["description", "counterpartyName", "notes", "reviewStatus"].map(key => [key, key === "counterpartyName" || key === "notes" ? (body[key] || null) : body[key]]));
      body.transactionId = selectedTransaction?.id;
      body.reason = entries.reason;
      body.metadata = metadata;
      if (formData.get("replaceCategories") === "on") body.allocations = allocations;
      else delete body.allocations;
      for (const key of ["description", "counterpartyName", "notes", "reviewStatus", "replaceCategories"]) delete body[key];
    }
    if (form === "reverse") {
      const replacementKind = String(body.replacementKind ?? "");
      const replacement: Record<string, unknown> | null = replacementKind ? {
        kind: replacementKind, occurredOn: body.replacementOn, description: body.replacementDescription,
        source: "manual", reviewStatus: body.replacementReviewStatus,
        ...(replacementKind === "income" ? { accountId: body.replacementAccountId, amountMinor: body.amountMinor, categoryId: body.replacementCategoryId || null } : {}),
        ...(replacementKind === "expense" ? { accountId: body.replacementAccountId, amountMinor: body.amountMinor, paymentMethod: body.replacementPaymentMethod, allocations } : {}),
        ...(replacementKind === "transfer" ? { fromAccountId: body.replacementFromAccountId, toAccountId: body.replacementToAccountId, amountMinor: body.amountMinor } : {}),
      } : null;
      const amountIsRequired = replacementKind !== "";
      if (amountIsRequired && (typeof body.amountMinor !== "string" || !/^[1-9]\d*$/.test(body.amountMinor))) { setBusy(false); setMessage("Informe um valor positivo para a substituição."); return; }
      Object.assign(body, { transactionId: selectedTransaction?.id, reason: entries.reason, occurredOn: entries.occurredOn, ...(replacement ? { replacement } : {}) });
      for (const key of ["replacementKind", "replacementOn", "replacementDescription", "replacementReviewStatus", "replacementAccountId", "replacementCategoryId", "replacementPaymentMethod", "replacementFromAccountId", "replacementToAccountId", "amountMinor", "allocationCategoryId", "allocationAmount"]) delete body[key];
      if (pendingReverseReview?.signature !== JSON.stringify({ path: `/api/v1/transactions/reverse`, body })) {
        const signature = JSON.stringify({ path: "/api/v1/transactions/reverse", body });
        setPendingReverseReview({ signature, reason: String(entries.reason ?? ""), replacement }); setBusy(false); return;
      }
    }
    if (["income", "expense", "transfer", "purchase", "cashback", "refund", "payment", "statementAdjustment", "realizeForecast"].includes(form)) body.source = "manual";
    for (const key of ["institutionId", "parentId", "categoryId"]) if (body[key] === "") body[key] = null;
    for (const key of ["postedOn", "counterpartyName", "notes"]) if (body[key] === "") body[key] = null;
    if (form === "statementAdjustment" && body.statementId === "") delete body.statementId;
    if (body.cardStatementId === "") delete body.cardStatementId;
    delete body.allocationCategoryId; delete body.allocationAmount; delete body.allocationMode;
    if (form === "expense" || form === "purchase") delete body.categoryId;
    if (form === "purchase") delete body.paymentMethod;
    if (form === "institution") Object.assign(body, { name: entries.name });
    if (form === "category") Object.assign(body, { name: entries.name, type: entries.type, parentId: entries.parentId || null });
    for (const key of ["installmentCount", "closingDay", "dueDay"]) if (typeof body[key] === "string" && body[key] !== "") body[key] = Number(body[key]);
    if (form === "account" && body.type === "credit_card") {
      body.cardSettings = {
        reportingAccountId: body.reportingAccountId || null,
        creditLimitMinor: body.creditLimitMinor ?? null,
        closingDay: body.closingDay === "" ? undefined : body.closingDay,
        dueDay: body.dueDay === "" ? undefined : body.dueDay,
        billingTimezone: "America/Sao_Paulo",
        billingMode: "manual",
      };
      delete body.creditLimitMinor; delete body.closingDay; delete body.dueDay; delete body.reportingAccountId;
    }
    if (form === "configureCard") {
      delete body.description;
      if (body.reportingAccountId === "") body.reportingAccountId = null;
    }
    if (form === "statementAdjustment") body.confirmsUnrecordedDebt = entries.confirmsUnrecordedDebt === "on";
    if (form === "allocateOpeningDebt") {
      if (!body.statementId) delete body.statementId;
      body.confirmsOutstandingDebt = entries.confirmsOutstandingDebt === "on";
    }
    const endpoint: Record<Action, string> = {
      allocateOpeningDebt: "/api/v1/statements/opening-debt",
      correctOpeningBalance: "/api/v1/accounts/opening-balance", institution: "/api/v1/institutions", account: "/api/v1/accounts", configureCard: "/api/v1/cards/configuration", category: "/api/v1/categories",
      income: "/api/v1/transactions/income", expense: "/api/v1/transactions/expense", transfer: "/api/v1/transactions/transfer",
      purchase: "/api/v1/transactions/credit-purchase", cashback: "/api/v1/transactions/cashback", refund: "/api/v1/transactions/refund",
      statementAdjustment: "/api/v1/statements/adjustment", payment: "/api/v1/statements/payment", close: "/api/v1/statements/close",
      forecast: "/api/v1/expense-forecasts", realizeForecast: `/api/v1/expense-forecasts/${selectedForecast?.id}/realize`,
      cancelForecast: `/api/v1/expense-forecasts/${selectedForecast?.id}/cancel`, correct: "/api/v1/transactions/correct", reverse: "/api/v1/transactions/reverse",
    };
    const path = endpoint[form];
    const operation: Record<string, string> = { income: "income", expense: "expense", transfer: "transfer", purchase: "credit_purchase", cashback: "cashback", refund: "refund", statementAdjustment: "statement_adjustment", payment: "statement_payment" };
    const previewBody = operation[form] ? { ...body, operation: operation[form] } : null;
    const signature = JSON.stringify({ path, body });
    const idempotencyKey = pendingRequest?.signature === signature ? pendingRequest.key : crypto.randomUUID();
    setPendingRequest({ signature, key: idempotencyKey });
    const conflict = duplicate?.signature === signature ? duplicate : null;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const explicitSeparate = submitter instanceof HTMLButtonElement && submitter.name === "pluggyConfirmSeparate";
    const confirmationHeader: Record<string, string> = conflict && (conflict.confirmed || explicitSeparate)
      ? { "x-pluggy-confirm-separate": conflict.token } : {};
    const recordDuplicate = (error: { code?: string; details?: { matches?: PluggyDuplicateMatch[]; confirmationToken?: string } } | undefined) => {
      if (error?.code !== "PLUGGY_POSSIBLE_DUPLICATE" || typeof error.details?.confirmationToken !== "string") return;
      setDuplicate({ signature, token: error.details.confirmationToken, matches: error.details.matches ?? [], confirmed: false });
    };
    if (previewBody && pendingPreview?.signature !== signature) {
      try {
        const response = await request("/api/v1/transactions/preview", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": idempotencyKey, ...confirmationHeader }, body: JSON.stringify(previewBody) });
        const result = await response.json().catch(() => null);
        if (!response.ok) { recordDuplicate(result?.error); setMessage(result?.error?.message ?? "Não foi possível validar esta operação."); return; }
        if (conflict && explicitSeparate) setDuplicate({ ...conflict, confirmed: true });
        setPendingPreview({ signature, data: result.data });
        return;
      } catch { setMessage("Falha de conexão ao validar. Revise os dados e tente novamente."); return; }
      finally { setBusy(false); }
    }
    try {
      const response = await request(path, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": idempotencyKey, ...confirmationHeader }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok) { recordDuplicate(result?.error); setMessage(result?.error?.message ?? "Não foi possível salvar."); return; }
      setDuplicate(null);
      setPendingRequest(null); setPendingPreview(null); setPendingReverseReview(null); setForm(null); setSelectedForecast(null); setSelectedTransaction(null); setInitialStatementId(undefined); setMessage(form === "close" ? "Fatura fechada." : form === "payment" ? "Pagamento registrado." : form === "statementAdjustment" ? "Ajuste registrado." : ["income", "expense", "transfer", "purchase", "cashback", "refund"].includes(form) ? "Transação salva." : "Registro salvo."); setReloadToken(value => value + 1); if (openNew) router.replace("/entries"); else router.refresh();
    } catch { setMessage("Falha de conexão. Tente novamente; a mesma chave de idempotência será reutilizada."); }
    finally { setBusy(false); }
  }

  const showAnalytics = section === "overview" || section === "reports";
  const showReport = showAnalytics || section === "investments";
  const referencesLoading = !hasData && !dataError;
  const historyLoading = loadedHistoryScope !== historyScope && !dataError;

  return <AppShell createDisabled={!authenticated || showingPluggy || dataLoading || Boolean(dataError)} newTransactionDisabled={!authenticated || showingPluggy || !hasData || Boolean(dataError)} section={section} title={selectedAccount?.name ?? current.title} description={accountId ? "" : current.intro} compact={Boolean(accountId) || section === "statements"} showOperations={!accountId}
    accountControl={section === "investments" && <InvestmentAccountFilter investment={currentReport?.investments}
      references={references} value={investmentId} onChange={setInvestmentId} />}
    beforeTitle={accountId ? <Link href="/accounts" className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />Contas
    </Link> : undefined}
    headerControl={accountId ? <DashboardPeriodSelect range={spendingRange} setRange={setSpendingRange} label="Período da conta" />
      : section === "entries" ? <DashboardPeriodSelect allowCustom range={entryRange} setRange={setEntryRange} label="Período das transações" />
      : section === "statements" ? <DashboardPeriodSelect allowCustom range={statementRange} setRange={setStatementRange} label="Período das faturas" />
      : section === "overview" ? <div className="grid shrink-0 justify-items-center gap-x-3 gap-y-1 py-2 sm:flex sm:items-center md:grid lg:flex">
        <DashboardPeriodSelect range={homeRange} setRange={setHomeRange} cycleStartDay={cycleStartDay} datesTooltip />
        <div role="group" aria-label="Modo de visualização" aria-busy={savingPreferences} className="relative isolate grid grid-cols-2 rounded-full bg-muted p-0.5">
          <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-0.125rem)] rounded-full bg-background ${financial ? "translate-x-full" : "translate-x-0"} ${slideMode ? "motion-safe:transition-[translate] motion-safe:duration-180 motion-safe:ease-[cubic-bezier(0.77,0,0.175,1)]" : ""}`} />
          {([["calendar", "Calendário"], ["financial", "Financeiro"]] as const).map(([periodMode, label]) => {
            const selected = preferences.periodMode === periodMode;
            return <Button key={periodMode} type="button" variant="ghost" disabled={!authenticated}
              aria-label={`Mês ${label.toLocaleLowerCase("pt-BR")}`} aria-pressed={selected} aria-disabled={savingPreferences || undefined}
              onClick={event => {
                if (selected || savingPreferences) return;
                setSlideMode(event.detail > 0);
                void savePreferences({ periodMode });
              }}
              className="relative rounded-full px-2.5 text-sm text-muted-foreground aria-pressed:text-foreground pointer-fine:min-h-8 hover:bg-transparent">
              {label}
            </Button>;
          })}
        </div>
        {pluggy.configured && <div role="group" aria-label="Fonte dos dados" className="flex rounded-full bg-muted p-0.5">
          {([["marvin", "Marvin"], ["pluggy", "Pluggy"]] as const).map(([value, label]) =>
            <Button key={value} variant="ghost" type="button" aria-pressed={pluggy.source === value}
              onClick={() => pluggy.setSource(value)}
              className="min-h-11 rounded-full px-3 text-sm aria-pressed:bg-background pointer-fine:min-h-8">
              {label}
            </Button>
          )}
        </div>}
      </div>
      : section === "reports" || section === "investments" ? <DashboardPeriodSelect range={range} setRange={setRange} label={section === "reports" ? "Período do relatório" : "Período dos investimentos"} /> : undefined}
    titleAction={section === "entries" && (!dataError || hasData) ? <a href="#previsoes" className="ml-auto hidden min-h-11 items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:inline-flex">Ver previsões<ArrowDownIcon aria-hidden="true" className="size-4" /></a> : undefined}
    onCreate={action => { setSelectedForecast(null); setSelectedTransaction(null); setInitialStatementId(undefined); setMessage(""); setForm(action); }}
    onSignOut={async () => {
      if (exit) return exit();
      if (!authenticated) return;
      try {
        const response = await request("/api/auth/session", { method: "DELETE", headers: { "x-csrf-token": csrf } });
        if (!response.ok) { setMessage("Não foi possível sair agora. Tente novamente."); return; }
        router.replace("/login");
      } catch { setMessage("Não foi possível conectar para sair. Tente novamente."); }
    }}>
        {!showingPluggy && <WorkspaceLoadAlert resources={[
          { label: "os dados", error: dataError, stale: hasData },
          { label: "os gráficos", error: showAnalytics ? analyticsError : null, stale: !!dashboardAnalytics && !dashboardBlocked },
          { label: "o relatório", error: showReport ? reportError : null, stale: !!dashboardReport && !dashboardBlocked },
        ]} onRetry={() => dataError === "failed" ? setReloadToken(value => value + 1) : setReportReload(value => value + 1)} />}
        {message && !form && <Alert role="status" className="mb-5"><AlertDescription>{message}</AlertDescription></Alert>}
        {!showingPluggy && showReport && reportLoading && <p role="status" className="sr-only">{report ? "Atualizando relatório…" : "Carregando relatório…"}</p>}
        {section === "investments" && authenticated && (!reportError || currentReport) && <InvestmentOverview
          refreshReport={() => setReportReload(value => value + 1)}
          investment={currentReport?.investments} references={references} csrf={csrf} reloadToken={reloadToken} to={currentReport?.to ?? reportPeriod(range).to}
          loading={!currentReport} createDisabled={!hasData || dataLoading || Boolean(dataError)}
          accountId={investmentId} from={currentReport?.from ?? reportPeriod(range).from}
        />}
        {section === "settings" && <FinancialCycleSettings key={preferences.cycleStartDay} startDay={preferences.cycleStartDay} accounts={references.accounts}
          disabled={!authenticated || savingPreferences} saving={savingPreferences} onSave={day => { void savePreferences({ cycleStartDay: day }); }} />}
        {section === "settings" && authenticated && <PluggySettingsPanel
          settings={pluggy.settings} connections={pluggy.connections} accounts={references.accounts}
          loading={pluggy.settingsLoading} error={pluggy.settingsError} onRetry={pluggy.refreshSettings}
          onSaveSettings={pluggy.saveSettings} onAddConnection={pluggy.addConnection}
          onSaveLinks={pluggy.saveLinks} onRun={pluggy.run}
        />}
        {section === "settings" && authenticated && pluggy.settings?.reconciliationEnabled && <PluggyReview
          csrf={csrf} authenticated={authenticated} accounts={references.accounts} categories={references.categories}
          observationId={pluggyReviewId} onApplied={() => setReloadToken(value => value + 1)}
        />}
        {showingPluggy && <PluggyDashboard from={reportFrom} to={reportTo} snapshot={pluggy.snapshot}
          loading={pluggy.snapshotLoading} error={pluggy.snapshotError} onRetry={pluggy.refreshSnapshot} />}
        {showingPluggy || (dataError && !hasData) ? null : <>
          {(section === "overview" || section === "statements") && openingDebtCards(references).length > 0 &&
            <Alert className="mb-4">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>Vincule a dívida inicial ou corrija a fatura associada.</span>
                <Button className="min-h-11" variant="outline" onClick={() => setForm("allocateOpeningDebt")}>{actionLabels.allocateOpeningDebt}</Button>
              </AlertDescription>
            </Alert>}
          {section === "overview" && <DashboardOverview referencesLoading={referencesLoading} newTransactionIds={newTransactionIds}
            csrf={authenticated && hasData && !dataLoading && !dataError && !dashboardStale && !reportError ? csrf : undefined}
            refreshReport={() => setReportReload(value => value + 1)}
            series={dashboardAnalytics?.series ?? []} categories={dashboardAnalytics?.categories ?? []}
            analyticsLoading={!dashboardAnalytics && (analyticsLoading || !analyticsError)} analyticsUnavailable={Boolean(analyticsError && !dashboardAnalytics)}
            period={dashboardReport ?? { from: reportFrom, to: reportTo }} financial={dashboardFallback?.financial ?? financial}
            periodStatus={dashboardStale ? dashboardPeriodStatus : undefined}
            references={references} report={dashboardReport} reportError={Boolean(reportError && !dashboardReport)} />}
          {section === "settings" && <Card><CardHeader><CardTitle><h2>Cadastros e configurações</h2></CardTitle><CardDescription>Crie os cadastros usados nos lançamentos e ajuste o fechamento dos cartões.</CardDescription></CardHeader><CardContent><div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">{settingsActions.filter(action => !["correctOpeningBalance", "allocateOpeningDebt"].includes(action)).map(action => <Button key={action} variant="outline" disabled={referencesLoading} onClick={() => setForm(action)}>{actionLabels[action]}</Button>)}</div><div className="mt-6 border-t pt-5"><h3 className="font-medium">Ajustes de abertura</h3><p className="mt-1 text-sm text-muted-foreground">Corrija o saldo cadastrado ou vincule a dívida inicial de um cartão à fatura.</p><div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap">{settingsActions.filter(action => ["correctOpeningBalance", "allocateOpeningDebt"].includes(action)).map(action => <Button key={action} variant="outline" disabled={referencesLoading} onClick={() => setForm(action)}>{actionLabels[action]}</Button>)}</div></div></CardContent></Card>}
          {section === "accounts" && (accountId ? <div className="grid gap-3 sm:gap-4">
            {selectedAccount || referencesLoading ? <>
              <div className="grid min-w-0 gap-0.5">
                <p className="text-sm text-muted-foreground">Saldo atual</p>
                {selectedAccount ? <>
                  <p className="font-mono text-xl font-medium tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(selectedAccount.balanceMinor, selectedAccount.currency)}</p>
                  <p className="text-xs text-muted-foreground">{({ checking: "Conta corrente", savings: "Poupança", cash: "Dinheiro", investment: "Conta de investimento" } as Record<string, string>)[selectedAccount.type] ?? "Conta"}</p>
                </> : <div role="status"><span className="sr-only">Carregando saldo</span><Skeleton aria-hidden="true" className="h-7 w-32" /></div>}
              </div>
              <SpendingBreakdown key={accountId} accountId={accountId} period={reportPeriod(spendingRange)} reloadToken={reloadToken} />
            </> : <EmptyInline text="Conta não encontrada." />}
          </div> : <ResourceSection loading={referencesLoading} title="Suas contas" detail="Saldos derivados do saldo inicial e das movimentações registradas." rows={references.accounts.filter(account => account.type !== "credit_card")} linkAccounts />)}
          {section === "cards" && <ResourceSection loading={referencesLoading} title="Seus cartões" detail="Saldos e limites disponíveis dos cartões cadastrados." rows={references.accounts.filter(account => account.type === "credit_card")} linkCards />}
          {section === "entries" && <>
            <TransactionList loading={historyLoading} newTransactionIds={newTransactionIds} rows={references.transactions} transactionActions={{ correct: transaction => openTransactionAction("correct", transaction), reverse: transaction => openTransactionAction("reverse", transaction) }} />
            <ExpenseForecasts loading={historyLoading} forecasts={forecasts} references={references} setForm={setForm} onRealize={forecast => openForecastAction("realizeForecast", forecast)} onCancel={forecast => openForecastAction("cancelForecast", forecast)} />
          </>}
          {section === "statements" && <StatementSection loading={historyLoading} rows={references.statements} period={historyPeriod} onStatementAction={openStatementAction} onAdjust={() => { setMessage(""); setForm("statementAdjustment"); }} />}
          {section === "reports" && <div className="grid gap-3 sm:gap-4">
            {(!reportError || currentReport) && <ReportsDashboard
              spending={<SpendingBreakdown period={reportPeriod(range)} reloadToken={reloadToken} />}
              series={currentAnalytics?.series ?? []} categories={currentAnalytics?.categories ?? []}
              analyticsLoading={analyticsLoading || (!currentAnalytics && !analyticsError)} analyticsUnavailable={!!analyticsError && !currentAnalytics}
              range={range} report={currentReport} reloadToken={reloadToken}
            />}
            <ReportCommitments statements={references.statements} forecasts={forecasts} loading={referencesLoading} />
          </div>}
        </>}
    {form && (!dataError || hasData) && <CategoryCreationContext value={createInlineCategory}><ActionDialog investment={section === "investments"} loading={referencesLoading} action={form} busy={busy} message={message} close={closeDialog} submit={submit} references={references} selectedTransaction={selectedTransaction} selectedForecast={selectedForecast} initialStatementId={initialStatementId} setAction={action => { setSelectedForecast(null); setSelectedTransaction(null); setForm(action); }} pendingPreview={pendingPreview} pendingReverseReview={pendingReverseReview} pluggyDuplicate={duplicate && !duplicate.confirmed ? duplicate.matches : undefined} clearPreview={() => { setDuplicate(null); setPendingPreview(null); setPendingReverseReview(null); }} /></CategoryCreationContext>}
  </AppShell>;
}

function EmptyInline({ text }: { text: string }) { return <Empty><EmptyDescription>{text}</EmptyDescription></Empty>; }

type StatementRowAction = (action: "close" | "payment", statementId: string) => void;

function StatementSection({ rows, period, loading, onStatementAction, onAdjust }: {
  rows: StatementOption[];
  period: DateRange;
  loading: boolean;
  onStatementAction: StatementRowAction;
  onAdjust: () => void;
}) {
  return <Card className="gap-1">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle><h2>Faturas dos cartões</h2></CardTitle>
      <Button variant="outline" disabled={loading} onClick={onAdjust}>Ajustar fatura</Button>
    </CardHeader>
    <CardContent aria-busy={loading}>
      {loading ? <ListSkeleton rows={2} rowClassName="min-h-16" /> : !rows.length
        ? <p className="py-2 text-sm text-muted-foreground">Nenhuma fatura encontrada neste período.</p>
        : <ul className="divide-y divide-border">{rows.map(row => {
          const action = row.status === "open" ? "close" : canPayStatement(row) ? "payment" : null;
          const amount = row.creditBalanceMinor && BigInt(row.creditBalanceMinor) > 0n
            ? { label: "Crédito", minor: row.creditBalanceMinor }
            : row.remainingMinor !== undefined && BigInt(row.remainingMinor) > 0n
              ? { label: "A pagar", minor: row.remainingMinor }
              : row.billedMinor !== undefined ? { label: "Total", minor: row.billedMinor } : null;
          const dueDate = formatDate(row.dueOn);
          const outsidePeriod = row.dueOn < period.from || row.dueOn > period.to;
          const currency = (minor: string) => formatCurrencyMinor(minor, row.currency);
          return <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(7rem,0.6fr)] items-start gap-3 py-3 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_8rem] sm:items-center sm:gap-x-4">
            <div className="grid min-w-0 gap-1">
              <p className="font-medium [overflow-wrap:anywhere]">{row.cardAccountName}</p>
              <p className={`text-xs ${row.status === "overdue" ? "text-destructive" : "text-muted-foreground"}`}>
                {row.status === "overdue" ? "Venceu em" : `${statementStatusLabel(row.status)} · Vence em`} <time dateTime={row.dueOn}>{dueDate}</time>
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere] empty:hidden">
                {outsidePeriod && <span>Fora do período</span>}
                {row.billedMinor !== undefined && amount?.label !== "Total" && <span>Total {currency(row.billedMinor)}</span>}
                {row.paidMinor !== undefined && <span>Pago {currency(row.paidMinor)}</span>}
                {row.openingDebtMinor && BigInt(row.openingDebtMinor) > 0n && <span>Dívida inicial {currency(row.openingDebtMinor)}</span>}
              </div>
            </div>
            <div className="grid min-w-0 gap-2 text-right sm:contents">
              <div className="text-right">{amount && <>
                <p className="text-xs text-muted-foreground">{amount.label}</p>
                <p className="font-mono font-medium tabular-nums [overflow-wrap:anywhere]">{currency(amount.minor)}</p>
              </>}</div>
              {action && <Button type="button" variant="outline" className="justify-self-end" onClick={() => onStatementAction(action, row.id)} aria-label={`${actionLabels[action]} de ${row.cardAccountName} com vencimento em ${dueDate}`}>
                {actionLabels[action]}
              </Button>}
            </div>
          </li>;
        })}</ul>}
    </CardContent>
  </Card>;
}

function ResourceSection({ title, detail, rows, linkAccounts, linkCards, loading = false }: {
  loading?: boolean; title: string; detail: string; linkAccounts?: boolean; linkCards?: boolean; rows: AccountOption[];
}) {
  return <Card><CardHeader><CardTitle><h2>{title}</h2></CardTitle><CardDescription>{detail}</CardDescription></CardHeader><CardContent className={loading || !linkCards ? "min-h-48" : undefined} aria-busy={loading}>{loading ? <ListSkeleton /> : <Rows rows={rows} empty="Ainda não há registros. Adicione o primeiro para começar." linkAccounts={linkAccounts} linkCards={linkCards} />}</CardContent></Card>;
}

function Rows({ rows, empty, transactionActions, linkAccounts, linkCards }: { linkAccounts?: boolean; linkCards?: boolean; rows: (AccountOption | CategoryOption | TransactionOption)[]; empty: string; transactionActions?: { correct: (transaction: TransactionOption) => void; reverse: (transaction: TransactionOption) => void } }) {
  const { accountHref } = useWorkspaceClient();
  if (!rows.length) return linkAccounts || linkCards ? <Empty><EmptyDescription>{linkCards ? "Você ainda não cadastrou nenhum cartão." : "Você ainda não cadastrou nenhuma conta."}</EmptyDescription><Link href="/settings" className={buttonVariants({ variant: "outline", className: "mt-3" })}>{linkCards ? "Cadastrar cartão em configurações" : "Cadastrar conta em configurações"}</Link></Empty> : <EmptyInline text={empty} />;
  return <ul className="divide-y divide-border">{rows.map(row => {
    let title: string, detail: string, amount = "";
    if ("balanceMinor" in row) { title = row.name; detail = `${row.type === "credit_card" ? "Cartão" : "Conta"} · ${row.currency}${row.type === "credit_card" && row.availableCreditMinor !== undefined ? ` · ${row.availableCreditMinor === null ? "Limite não definido" : `Limite disponível ${formatMinor(row.availableCreditMinor, row.currency)}`}` : ""}`; amount = formatMinor(row.balanceMinor, row.currency); }
    else if ("occurredOn" in row) { title = row.description; detail = [formatDate(row.occurredOn), transactionKindLabel(row.kind), row.counterpartyName].filter(Boolean).join(" · "); amount = row.entries?.map(entry => entry.currency ? formatMinor(entry.amountMinor, entry.currency) : entry.amountMinor).join(" / ") ?? ""; }
    else { title = row.name; detail = row.type === "income" ? "Categoria de receita" : "Categoria de despesa"; }
    return <li id={"occurredOn" in row ? `transaction-${row.id}` : undefined} key={row.id} className="py-3">
      <div className={linkAccounts ? "grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4" : "flex flex-wrap items-start justify-between gap-3"}><div className="min-w-0 flex-1 basis-36"><p className="break-words text-sm font-medium">{linkAccounts && "balanceMinor" in row ? <Link className="inline-flex min-h-11 max-w-full items-center font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]" href={accountHref(row.id)}><span>{title}</span></Link> : title}</p><p className="mt-1 break-words text-xs leading-5 text-muted-foreground">{detail}</p>{"occurredOn" in row && <>{row.reviewStatus && row.reviewStatus !== "confirmed" && <Badge variant="outline" className="mt-2">Precisa revisar</Badge>}{row.notes && <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">{row.notes}</p>}</>}</div>{amount && <div>{linkCards && <p className="mb-1 text-xs text-muted-foreground">Saldo do cartão</p>}<span className={`max-w-full break-words font-mono text-sm font-medium tabular-nums [overflow-wrap:anywhere] ${"balanceMinor" in row && BigInt(row.balanceMinor) < 0n ? "text-destructive" : "balanceMinor" in row && BigInt(row.balanceMinor) > 0n ? "text-success" : ""}`}>{amount}</span></div>}</div>
      {transactionActions && "occurredOn" in row && <details className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm"><summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-primary">Detalhes, revisões e vínculos</summary><div className="mt-3 grid gap-3 text-xs text-muted-foreground">
        <p>O histórico preserva as revisões deste lançamento.</p>
        <div><p className="font-medium text-foreground">Contas movimentadas</p>{row.entries?.map((entry, index) => <p key={`${entry.accountId}-${index}`} className="mt-1 flex flex-wrap justify-between gap-2 [&>span]:min-w-0 [&>span]:max-w-full [&>span]:break-words"><span>{entry.accountName}</span><span className="tabular-nums">{formatMinor(entry.amountMinor, entry.currency)}</span></p>)}</div>
        {row.allocations?.length ? <div><p className="font-medium text-foreground">Categorias atuais</p>{row.allocations.map((allocation, index) => <p key={`${allocation.categoryId}-${index}`} className="mt-1 flex flex-wrap justify-between gap-2 [&>span]:min-w-0 [&>span]:max-w-full [&>span]:break-words"><span>{allocation.categoryName ?? "Sem categoria"}</span><span className="tabular-nums">{formatMinor(allocation.amountMinor, row.entries?.[0]?.currency ?? "BRL")}</span></p>)}</div> : null}
        {(row.reversalOfTransactionId || row.reversedByTransactionIds?.length) && <div><p className="font-medium text-foreground">Vínculos</p>{row.reversalOfTransactionId && <a className="inline-flex min-h-11 max-w-full items-center font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]" href={`#transaction-${row.reversalOfTransactionId}`}>Reverte o lançamento {row.reversalOfTransactionId.slice(0, 8)}</a>}{row.reversedByTransactionIds?.map(id => <a key={id} className="mt-1 block inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline" href={`#transaction-${id}`}>Revertido pelo lançamento {id.slice(0, 8)}</a>)}</div>}
        {!!row.revisions?.length && <div><p className="font-medium text-foreground">Revisões registradas</p><ol className="mt-1 grid gap-2">{row.revisions.map(revision => <li key={revision.id} className="border-l-2 border-primary/30 pl-2"><strong>Revisão {revision.revisionNumber}</strong> · {revision.reason}<br />Por {revision.actor} ({revision.source}) em {new Date(revision.createdAt).toLocaleString("pt-BR")}</li>)}</ol><p className="mt-2 text-muted-foreground">Consulte o motivo e a autoria de cada revisão acima.</p></div>}
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => transactionActions.correct(row)}>Corrigir dados ou categoria</Button>{row.canReverse && <Button variant="outline" onClick={() => transactionActions.reverse(row)}>Cancelar lançamento</Button>}</div>
      </div></details>}
    </li>;
  })}</ul>;
}

function ExpenseForecasts({ forecasts, references, setForm, onRealize, onCancel, loading = false }: { loading?: boolean; forecasts: ExpenseForecastOption[]; references: References; setForm: (action: Action) => void; onRealize: (forecast: ExpenseForecastOption) => void; onCancel: (forecast: ExpenseForecastOption) => void }) {
  const groups: [ExpenseForecastOption["status"], string][] = [["projected", "Projetadas"], ["realized", "Realizadas"], ["cancelled", "Canceladas"]];
  return <Card id="previsoes" className="mt-6 scroll-mt-20"><CardHeader><div className="flex flex-wrap items-start justify-between gap-4"><div className="flex flex-col gap-1"><CardTitle><h2>Previsões avulsas</h2></CardTitle><CardDescription>Compromissos esperados. Só alteram o saldo e as despesas quando realizados.</CardDescription></div><Button disabled={loading} onClick={() => setForm("forecast")}>Nova previsão</Button></div></CardHeader>
    <CardContent className="grid gap-5">{groups.map(([status, title]) => {
      const items = forecasts.filter(forecast => forecast.status === status).sort((a, b) => a.expectedOn.localeCompare(b.expectedOn));
      return <section key={status} aria-labelledby={`forecast-${status}`}><div className="flex items-baseline gap-2"><h3 id={`forecast-${status}`} className="font-medium">{title}</h3><span className="text-xs tabular-nums text-muted-foreground">{loading ? "…" : `(${items.length})`}</span></div><div className="flow-root">{loading ? <ListSkeleton rows={1} /> : items.length ? <ul className="mt-2 divide-y divide-border">{items.map(forecast => {
        const account = references.accounts.find(item => item.id === forecast.accountId);
        const category = references.categories.find(item => item.id === forecast.categoryId);
        return <li key={forecast.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{forecast.description}</p><p className="mt-1 text-xs text-muted-foreground">{formatDate(forecast.expectedOn)} · {account?.name ?? "Conta"} · {category?.name ?? "Sem categoria"}</p>{forecast.realizedTransactionId && <a className="mt-1 inline-block inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline text-xs" href={`/entries#transaction-${forecast.realizedTransactionId}`}>Ver despesa realizada</a>}</div><div className="flex max-w-full flex-wrap items-center gap-3"><strong className="break-words font-mono text-sm tabular-nums">{formatMinor(forecast.amountMinor, forecast.currency)}</strong>{status === "projected" && <div className="flex gap-1"><Button variant="outline" onClick={() => onRealize(forecast)}>Realizar</Button><Button variant="outline" onClick={() => onCancel(forecast)}>Cancelar</Button></div>}</div></li>;
      })}</ul> : <p className="mt-2 text-sm text-muted-foreground">Nenhuma previsão {status === "projected" ? "projetada" : status === "realized" ? "realizada" : "cancelada"} neste período.</p>}</div></section>;
    })}</CardContent>
  </Card>;
}
