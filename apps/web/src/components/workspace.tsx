"use client";

import { WorkspaceLoadAlert, type LoadError } from "./workspace-load-alert";
import { useWorkspaceClient } from "./workspace-client";

import Link from "next/link";
import { afterDialogCloses } from "@/hooks/use-back-closes";
import { ArrowLeftIcon, ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CreateCategoryInput, CategoryReport, DashboardPreferences } from "@finance/contracts";
import { defaultDashboardPreferences, investmentCategories, recentTransactionCount } from "@finance/contracts/panel";
import { loadContracts, readAnswer } from "@/lib/contract-schemas";
import { addedTransactionIds, type TransactionSnapshot } from "./transaction-updates";
import { CategoryCreationContext } from "./category-picker";
import { Button, buttonVariants } from "@/components/ui/button";
import { SegmentedControl } from "./ui/segmented-control";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { DonutSkeleton, ListSkeleton } from "./workspace-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "./app-shell";
import { cycleStartDayFor, reportPath, sessionPath, workspacePath } from "./workspace-queries";
import { initialWorkspaceState, splitWorkspaceData, type WorkspaceData } from "./workspace-initial";
import { DashboardPeriodSelect } from "./dashboard-period-select";
import { useWorkspacePluggy } from "./workspace-pluggy";
import { forgetSpace, takeLostSpaceNotice } from "./active-space";
import { useWorkspaceSpaces } from "./workspace-spaces";
import { InvestmentAccountFilter } from "./investment-accounts";
import { readCategoryAllocations } from "./transaction-form-data";
import type { DateRange } from "./date-range-select";
import { TransactionList } from "./transaction-list";
import { FinancialCycleSettings } from "./financial-cycle-settings";
import { PluggySettingsPanel } from "./pluggy-settings";
import { SpendingBreakdown } from "./spending-breakdown";
import { ReportCommitments } from "./report-commitments";
import { reportRangeFor } from "./reports-data";
import type { PluggyDuplicateMatch } from "./action-dialog";
import { settingsActions, accountTypeLabel, actionLabels, canPayStatement, dueStatements, openingDebtCards, statementStatusLabel, type Section, type Action, type CategoryOption, type TransactionOption, type ExpenseForecastOption, type StatementOption, type References, type ReportData } from "./workspace-types";
import { useRouter } from "next/navigation";
import { isUuid } from "./workspace-route-data";
import { financialReportPeriod, isCivilDate, formatCurrencyMinor, formatDate, parseMajorToMinor, todayCivil, reportPeriod, type ReportRange } from "./finance-format";

// One block per screen, with everything it draws. A block per chart would make React hold each of them back for 300 ms.
const DashboardOverview = dynamic(() => import("./dashboard-overview").then(module => module.DashboardOverview), { loading: () => <ListSkeleton rows={6} /> });
// Not next/dynamic: while its code loads, React loses the level it adds to the tree, and every useId here would differ from the server.
const InvestmentOverview = lazy(() => import("./investment-overview").then(module => ({ default: module.InvestmentOverview })));
const ExpenseDonutChart = dynamic(() => import("./finance-charts").then(module => module.ExpenseDonutChart), { loading: () => <DonutSkeleton /> });
const ActionDialog = dynamic(() => import("./action-dialog").then(module => module.ActionDialog));
const PluggyDashboard = dynamic(() => import("./pluggy-dashboard").then(module => module.PluggyDashboard), { loading: () => <ListSkeleton /> });
const PluggyReview = dynamic(() => import("./pluggy-review").then(module => module.PluggyReview), { loading: () => <ListSkeleton /> });
const SpaceSettings = dynamic(() => import("./space-settings").then(module => module.SpaceSettings), { loading: () => <ListSkeleton /> });
const ReportsScreen = dynamic(() => import("./reports-screen").then(module => module.ReportsScreen), { loading: () => <ListSkeleton rows={6} /> });

class AccessDeniedError extends Error {}

export function Workspace({ section, accountId, openNew = false }: { section: Section; accountId?: string; openNew?: boolean }) {
  const client = useWorkspaceClient();
  const { request, takeInitial, discardInitial, subscribe, exit, localDemo } = client;
  const router = useRouter();
  const [first] = useState(() => initialWorkspaceState(client, section));
  const [authenticated, setAuthenticated] = useState<boolean | null>(first ? true : null);
  const [csrf, setCsrf] = useState(first?.csrf ?? "");
  const [form, setForm] = useState<Action | null>(openNew ? "expense" : null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [investmentId, setInvestmentId] = useState("");
  const [range, setRange] = useState<ReportRange>("month");
  const [homeRange, setHomeRange] = useState<ReportRange>("month");
  const [preferences, setPreferences] = useState(first?.preferences ?? defaultDashboardPreferences);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const cycleStartDay = cycleStartDayFor(section, preferences);
  const reportRange = section === "overview" ? homeRange : range;
  const { from: reportFrom, to: reportTo } = cycleStartDay === undefined
    ? reportPeriod(reportRange) : financialReportPeriod(reportRange, cycleStartDay);
  const pluggy = useWorkspacePluggy({
    authenticated: authenticated && !localDemo, overview: section === "overview", settingsPage: section === "settings", from: reportFrom, to: reportTo, csrf,
  });
  const { showingPluggy } = pluggy;
  const reportScope = `${reportFrom}:${reportTo}:${cycleStartDay ?? "calendar"}`;
  const [references, setReferences] = useState<References>(first?.data?.references ?? { accounts: [], categories: [], transactions: [], statements: [], institutions: [] });
  const [spendingRange, setSpendingRange] = useState<ReportRange>("month");
  const [statementRange, setStatementRange] = useState<ReportRange | DateRange>("month");
  const [entryRange, setEntryRange] = useState<ReportRange | DateRange>("month");
  const [entryCategory, setEntryCategory] = useState("");
  const historyPeriod = useMemo(() => {
    const selection = section === "entries" ? entryRange : section === "statements" ? statementRange : "month";
    return typeof selection === "string" ? reportPeriod(selection) : selection;
  }, [entryRange, section, statementRange]);
  const [dataLoading, setDataLoading] = useState(!first?.data);
  const [dataError, setDataError] = useState<LoadError>(null);
  const [loadedHistoryScope, setLoadedHistoryScope] = useState(first?.data?.scope ?? "");
  const historyScope = `${section}:${historyPeriod.from}:${historyPeriod.to}`;
  const [hasData, setHasData] = useState(Boolean(first?.data));
  const [newTransactionIds, setNewTransactionIds] = useState<string[]>([]);
  const previousTransactions = useRef<TransactionSnapshot | null>(first?.data ? { ids: new Set(first.data.references.transactions.map(row => row.id)), scope: first.data.scope, token: 0 } : null);
  const [report, setReport] = useState<{ range: string; data: ReportData } | null>(first?.report ?? null);
  const [reportError, setReportError] = useState<LoadError>(null);
  const [reportLoading, setReportLoading] = useState(!first?.report);
  const [reportReload, setReportReload] = useState(0);
  const [analytics, setAnalytics] = useState<{ range: string; series: ReportData[]; categories: CategoryReport[] } | null>(first?.analytics ?? null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<LoadError>(null);
  const [lastDashboard, setLastDashboard] = useState<{
    report: ReportData;
    analytics: NonNullable<typeof analytics>;
    financial: boolean;
  } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const { overview: spacesOverview, spaces, current: currentSpace, readOnly, failed: spacesFailed, unconfirmed: unconfirmedSpace, refresh: refreshSpaces } = useWorkspaceSpaces(authenticated, reloadToken);
  const [lostSpace, setLostSpace] = useState(false);
  const [pendingRequest, setPendingRequest] = useState<{ signature: string; key: string } | null>(null);
  const [duplicate, setDuplicate] = useState<{
    signature: string; token: string; matches: PluggyDuplicateMatch[]; confirmed: boolean;
  } | null>(null);
  const [pluggyReviewId, setPluggyReviewId] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<{ signature: string; data: Record<string, unknown> } | null>(null);
  const [purchaseHistory, setPurchaseHistory] = useState<TransactionOption[] | null>(null);
  const [forecasts, setForecasts] = useState<ExpenseForecastOption[]>(first?.data?.forecasts ?? []);
  const [initialStatementId, setInitialStatementId] = useState<string>();
  const [selectedTransaction, setSelectedTransaction] = useState<TransactionOption | null>(null);
  const [selectedForecast, setSelectedForecast] = useState<ExpenseForecastOption | null>(null);
  const [pendingReverseReview, setPendingReverseReview] = useState<{ signature: string; reason: string; replacement: Record<string, unknown> | null } | null>(null);

  useEffect(() => {
    setMessage("");
    setDuplicate(null);
    setPluggyReviewId(section === "settings" ? new URLSearchParams(window.location.search).get("pluggyReview") : null);
    if (section === "entries") {
      const link = new URLSearchParams(window.location.search);
      const category = link.get("category") ?? "";
      const period = { from: link.get("from") ?? "", to: link.get("to") ?? "" };
      setEntryCategory(category === "none" || isUuid(category) ? category : "");
      if (isCivilDate(period.from) && isCivilDate(period.to) && period.from <= period.to) setEntryRange(reportRangeFor(period));
    }
    setNewTransactionIds(current => current.length ? [] : current);
    setForm(null);
    setPendingPreview(null); setPendingReverseReview(null); setSelectedTransaction(null); setSelectedForecast(null); setInitialStatementId(undefined);
  }, [section]);

  // Fetches what the first click or navigation will need, once the screen is ready.
  useEffect(() => {
    const timer = setTimeout(() => { void Promise.allSettled([loadContracts(), import("./action-dialog"), import("./dashboard-overview"), import("./reports-screen"), import("./finance-charts"), import("./investment-overview")]); }, 1_500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (openNew) setForm("expense");
  }, [openNew]);

  useEffect(() => { if (takeLostSpaceNotice()) setLostSpace(true); }, []);

  useEffect(() => {
    if (takeInitial?.(sessionPath)) return;
    request(sessionPath, { cache: "no-store" }).then(response => response.json()).then(result => {
      if (result.data.dashboardPreferences) {
        setPreferences(result.data.dashboardPreferences);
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
      discardInitial?.();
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
  }, [authenticated, subscribe, discardInitial]);

  useEffect(() => {
    if (!newTransactionIds.length) return;
    const timer = setTimeout(() => setNewTransactionIds([]), 300);
    return () => clearTimeout(timer);
  }, [newTransactionIds]);

  useEffect(() => {
    if (!authenticated || showingPluggy) return;
    const path = workspacePath(section, historyPeriod);
    if (takeInitial?.(path)) return;
    let cancelled = false;
    setDataLoading(true); setDataError(null);
    request(path, { cache: "no-store" }).then(async response => {
      if (response.status === 401) { router.replace("/login"); return; }
      if (response.status === 403) throw new AccessDeniedError();
      if (!response.ok) throw new Error();
      const { data } = await response.json() as { data: WorkspaceData };
      if (cancelled) return;
      const scope = `${section}:${historyPeriod.from}:${historyPeriod.to}`;
      const snapshot = { ids: new Set(data.transactions.map(row => row.id)), scope, token: reloadToken };
      setNewTransactionIds(addedTransactionIds(previousTransactions.current, snapshot, section === "overview" ? recentTransactionCount : undefined));
      previousTransactions.current = snapshot;
      setLoadedHistoryScope(scope);
      setHasData(true);
      const loaded = splitWorkspaceData(data);
      setReferences(loaded.references);
      setForecasts(loaded.forecasts);
    }).catch(error => { if (!cancelled) setDataError(error instanceof AccessDeniedError ? "forbidden" : "failed"); })
      .finally(() => { if (!cancelled) setDataLoading(false); });
    return () => { cancelled = true; };
  }, [authenticated, reloadToken, router, historyPeriod, section, showingPluggy]);

  useEffect(() => {
    if (!authenticated || showingPluggy || (section !== "overview" && section !== "reports" && section !== "investments")) return;
    const path = reportPath(section, reportRange, { from: reportFrom, to: reportTo }, cycleStartDay);
    if (takeInitial?.(path)) return;
    const controller = new AbortController();
    const withAnalytics = section !== "investments";
    const load = async () => {
      const response = await request(path, { cache: "no-store", signal: controller.signal });
      if (response.status === 401) { router.replace("/login"); return; }
      if (response.status === 403) throw new AccessDeniedError();
      if (!response.ok) throw new Error();
      if (!withAnalytics) {
        const result = await readAnswer(response, contracts => contracts.monthlySummaryResponseSchema);
        if (!result.ok) throw new Error();
        if (!controller.signal.aborted) setReport({ range: reportScope, data: result.data });
        return;
      }
      const result = await readAnswer(response, contracts => contracts.dashboardReportResponseSchema);
      if (!result.ok) throw new Error();
      if (controller.signal.aborted) return;
      setReport({ range: reportScope, data: result.data.summary });
      setAnalytics({ range: reportScope, categories: result.data.categories, series: result.data.series });
    };
    setReportLoading(true); setReportError(null);
    if (withAnalytics) { setAnalyticsLoading(true); setAnalyticsError(null); }
    load().catch(error => {
      if (controller.signal.aborted) return;
      const reason = error instanceof AccessDeniedError ? "forbidden" : "failed";
      setReportError(reason);
      if (withAnalytics) setAnalyticsError(reason);
    }).finally(() => { if (!controller.signal.aborted) { setReportLoading(false); if (withAnalytics) setAnalyticsLoading(false); } });
    return () => controller.abort();
  }, [authenticated, section, reportRange, reportFrom, reportTo, reportScope, cycleStartDay, reloadToken, reportReload, router, showingPluggy]);

  // Only the refund form needs past purchases, so the whole history is read when it opens.
  const choosingPurchase = form === "refund";
  useEffect(() => {
    if (!authenticated || !choosingPurchase) return;
    const controller = new AbortController();
    request(`/api/v1/transactions?${new URLSearchParams({ from: "0001-01-01", to: todayCivil() })}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const { data } = await response.json() as { data: TransactionOption[] };
      if (!controller.signal.aborted) setPurchaseHistory(data);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setPurchaseHistory([]);
      setMessage("Não foi possível carregar as compras. Feche e abra o formulário para tentar novamente.");
    });
    return () => { controller.abort(); setPurchaseHistory(null); };
  }, [authenticated, choosingPurchase, request]);
  const formReferences = useMemo(() => purchaseHistory ? { ...references, transactions: purchaseHistory } : references, [references, purchaseHistory]);

  const currentAnalytics = analytics?.range === reportScope ? analytics : null;
  const currentReport = report?.range === reportScope ? report.data : null;
  const financial = cycleStartDay !== undefined;
  const dashboardBlocked = reportError === "forbidden" || analyticsError === "forbidden";

  useEffect(() => {
    if (section !== "overview") return;
    if (dashboardBlocked) setLastDashboard(null);
    else if (currentReport && currentAnalytics) setLastDashboard(last => last?.report === currentReport && last.analytics === currentAnalytics && last.financial === financial
      ? last : { report: currentReport, analytics: currentAnalytics, financial });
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
      const result = (await loadContracts()).dashboardPreferencesSchema.parse((await response.json()).data);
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
  const openTransactionAction = (action: "correct" | "reverse", transaction: TransactionOption) => { setSelectedTransaction(transaction); setSelectedForecast(null); setPendingReverseReview(null); setPendingPreview(null); setForm(action); };
  const openForecastAction = (action: "realizeForecast" | "cancelForecast", forecast: ExpenseForecastOption) => { setSelectedForecast(forecast); setSelectedTransaction(null); setPendingPreview(null); setForm(action); };
  const openStatementAction = (action: "close" | "payment", statementId?: string) => {
    setMessage("");
    setInitialStatementId(statementId);
    setForm(action);
  };
  const closeDialog = useCallback((returnToEntries = true) => { setForm(null); setMessage(""); setDuplicate(null); setPendingPreview(null); setPendingReverseReview(null); setSelectedTransaction(null); setSelectedForecast(null); setInitialStatementId(undefined); if (openNew && returnToEntries) afterDialogCloses(() => router.replace("/entries")); }, [openNew, router]);

  async function createInlineCategory(input: CreateCategoryInput, key: string): Promise<CategoryOption> {
    const response = await request("/api/v1/categories", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrf, "idempotency-key": key }, body: JSON.stringify(input) });
    if (!response.ok) throw new Error("Category creation failed");
    const result = await readAnswer(response, contracts => contracts.createdIdResponseSchemaEnvelope);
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
      for (const category of investmentCategories) {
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
      setPendingRequest(null); setPendingPreview(null); setPendingReverseReview(null); setForm(null); setSelectedForecast(null); setSelectedTransaction(null); setInitialStatementId(undefined); setMessage(form === "close" ? "Fatura fechada." : form === "payment" ? "Pagamento registrado." : form === "statementAdjustment" ? "Ajuste registrado." : ["income", "expense", "transfer", "purchase", "cashback", "refund"].includes(form) ? "Transação salva." : "Registro salvo."); setReloadToken(value => value + 1); if (openNew) afterDialogCloses(() => router.replace("/entries")); else router.refresh();
    } catch { setMessage("Falha de conexão. Tente novamente. O registro não será duplicado."); }
    finally { setBusy(false); }
  }

  const showAnalytics = section === "overview" || section === "reports";
  const showReport = showAnalytics || section === "investments";
  const referencesLoading = !hasData && !dataError;
  // Each screen asks only for the transactions it shows, so the ones left by another screen do not answer for this one.
  const historyPending = loadedHistoryScope !== historyScope;
  const historyLoading = historyPending && !dataError;
  const historyUnavailable = historyPending && Boolean(dataError);

  return <AppShell spaces={spaces} currentSpace={currentSpace} createDisabled={!authenticated || readOnly || showingPluggy || dataLoading || Boolean(dataError)} newTransactionDisabled={!authenticated || readOnly || showingPluggy || !hasData || Boolean(dataError)} section={section} accountName={selectedAccount?.name} showOperations={!accountId}
    accountControl={section === "investments" && <InvestmentAccountFilter investment={currentReport?.investments}
      references={references} value={investmentId} onChange={setInvestmentId} />}
    beforeTitle={accountId ? <Link href="/accounts" className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
      <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />Contas
    </Link> : undefined}
    headerControl={accountId ? <DashboardPeriodSelect range={spendingRange} setRange={setSpendingRange} label="Período da conta" />
      : section === "entries" ? <DashboardPeriodSelect allowCustom range={entryRange} setRange={setEntryRange} label="Período das transações" />
      : section === "statements" ? <DashboardPeriodSelect allowCustom range={statementRange} setRange={setStatementRange} label="Período das faturas" />
      : section === "overview" ? <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 py-2 md:grid md:justify-items-center md:gap-x-3 lg:flex lg:flex-nowrap">
        <DashboardPeriodSelect range={homeRange} setRange={setHomeRange} cycleStartDay={cycleStartDay} datesTooltip />
        <SegmentedControl className="[&>button]:min-w-11" label="Modo de visualização" busy={savingPreferences} disabled={!authenticated}
          value={preferences.periodMode} onChange={periodMode => void savePreferences({ periodMode })}
          items={[
            { value: "calendar", label: "Mês", accessibleLabel: "Mês calendário" },
            { value: "financial", label: "Ciclo", accessibleLabel: "Ciclo financeiro" },
          ]} />
        {pluggy.configured && <SegmentedControl label="Fonte dos dados" value={pluggy.source} onChange={pluggy.setSource}
          items={[{ value: "marvin", label: "Marvin" }, { value: "pluggy", label: "Pluggy" }]} />}
      </div>
      : section === "reports" || section === "investments" ? <DashboardPeriodSelect range={range} setRange={setRange} label={section === "reports" ? "Período do relatório" : "Período dos investimentos"} /> : undefined}
    onCreate={action => { setSelectedForecast(null); setSelectedTransaction(null); setInitialStatementId(undefined); setMessage(""); setForm(action); }}
    onSignOut={async () => {
      if (exit) return exit();
      if (!authenticated) return;
      try {
        const response = await request("/api/auth/session", { method: "DELETE", headers: { "x-csrf-token": csrf } });
        if (!response.ok) { setMessage("Não foi possível sair agora. Tente novamente."); return; }
        forgetSpace();
        router.replace("/login");
      } catch { setMessage("Não foi possível conectar para sair. Tente novamente."); }
    }}>
        {!showingPluggy && <WorkspaceLoadAlert resources={[
          { label: "os dados", error: dataError, stale: hasData },
          { label: "os gráficos", error: showAnalytics ? analyticsError : null, stale: !!dashboardAnalytics && !dashboardBlocked },
          { label: "o relatório", error: showReport ? reportError : null, stale: !!dashboardReport && !dashboardBlocked },
        ]} onRetry={() => dataError === "failed" ? setReloadToken(value => value + 1) : setReportReload(value => value + 1)} />}
        {lostSpace && <Alert role="status" className="mb-5"><AlertDescription>Você não participa mais do espaço que estava usando. Estes são os dados do seu próprio espaço.</AlertDescription></Alert>}
        {spacesFailed && <Alert className="mb-5"><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{unconfirmedSpace ? "Não foi possível confirmar qual espaço financeiro está aberto. Você pode consultar os dados, mas os lançamentos ficam bloqueados até a confirmação."
            : "Não foi possível carregar os espaços financeiros. Estes são os dados do seu próprio espaço."}</span>
          <Button variant="outline" onClick={refreshSpaces}>Tentar novamente</Button>
        </AlertDescription></Alert>}
        {section === "overview" && !!spacesOverview?.invitations.length && <Alert role="status" className="mb-4"><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{spacesOverview.invitations.length === 1 ? `Você recebeu um convite para o espaço ${spacesOverview.invitations[0]!.spaceName}.` : `Você recebeu ${spacesOverview.invitations.length} convites para espaços financeiros.`}</span>
          <Link href="/settings#espacos" className={buttonVariants({ variant: "outline" })}>Ver convites</Link>
        </AlertDescription></Alert>}
        {message && !form && <Alert role="status" className="mb-5"><AlertDescription>{message}</AlertDescription></Alert>}
        {!showingPluggy && showReport && reportLoading && <p role="status" className="sr-only">{report ? "Atualizando relatório…" : "Carregando relatório…"}</p>}
        {section === "investments" && authenticated && (!reportError || currentReport) && <Suspense fallback={<ListSkeleton rows={6} />}><InvestmentOverview
          refreshReport={() => setReportReload(value => value + 1)}
          investment={currentReport?.investments} references={references} csrf={csrf} reloadToken={reloadToken} to={currentReport?.to ?? reportPeriod(range).to}
          loading={!currentReport} createDisabled={readOnly || !hasData || dataLoading || Boolean(dataError)}
          accountId={investmentId} from={currentReport?.from ?? reportPeriod(range).from}
        /></Suspense>}
        {section === "settings" && <FinancialCycleSettings key={preferences.cycleStartDay} startDay={preferences.cycleStartDay} accounts={references.accounts}
          disabled={!authenticated || savingPreferences} saving={savingPreferences} onSave={day => { void savePreferences({ cycleStartDay: day }); }} />}
        {section === "settings" && authenticated && spacesOverview && currentSpace && <SpaceSettings overview={spacesOverview} current={currentSpace}
          csrf={csrf} reloadToken={reloadToken} onChanged={refreshSpaces} />}
        {section === "settings" && authenticated && !localDemo && !readOnly && <PluggySettingsPanel
          settings={pluggy.settings} connections={pluggy.connections} accounts={references.accounts}
          loading={pluggy.settingsLoading} error={pluggy.settingsError} connectionsError={pluggy.connectionsError} onRetry={pluggy.refreshSettings}
          onSaveSettings={pluggy.saveSettings} onAddConnection={pluggy.addConnection}
          onReplaceConnection={pluggy.replaceConnection} onRemoveConnection={pluggy.removeConnection}
          onSaveLinks={pluggy.saveLinks} onRun={pluggy.run}
        />}
        {section === "settings" && authenticated && !readOnly && pluggy.settings?.reconciliationEnabled && <PluggyReview
          csrf={csrf} authenticated={authenticated} accounts={references.accounts} categories={references.categories}
          observationId={pluggyReviewId} revision={pluggy.configurationRevision} onApplied={() => setReloadToken(value => value + 1)}
        />}
        {showingPluggy && <PluggyDashboard from={reportFrom} to={reportTo} snapshot={pluggy.snapshot}
          loading={pluggy.snapshotLoading} error={pluggy.snapshotError} onRetry={pluggy.refreshSnapshot} />}
        {showingPluggy || (dataError && !hasData) ? null : <>
          {!readOnly && (section === "overview" || section === "statements") && openingDebtCards(references).length > 0 &&
            <Alert className="mb-4">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                <span>Vincule a dívida inicial ou corrija a fatura associada.</span>
                <Button variant="outline" onClick={() => setForm("allocateOpeningDebt")}>{actionLabels.allocateOpeningDebt}</Button>
              </AlertDescription>
            </Alert>}
          {section === "overview" && <DashboardOverview referencesLoading={referencesLoading} transactionsLoading={historyLoading} transactionsUnavailable={historyUnavailable} newTransactionIds={newTransactionIds}
            csrf={authenticated && !readOnly && hasData && !dataLoading && !dataError && !dashboardStale && !reportError ? csrf : undefined}
            refreshReport={() => setReportReload(value => value + 1)}
            series={dashboardAnalytics?.series ?? []} categories={dashboardAnalytics?.categories ?? []}
            analyticsLoading={!dashboardAnalytics && (analyticsLoading || !analyticsError)} analyticsUnavailable={Boolean(analyticsError && !dashboardAnalytics)}
            period={dashboardReport ?? { from: reportFrom, to: reportTo }} financial={dashboardFallback?.financial ?? financial}
            periodStatus={dashboardStale ? dashboardPeriodStatus : undefined}
            references={references} report={dashboardReport} reportError={Boolean(reportError && !dashboardReport)} />}
          {section === "settings" && !readOnly && <Card><CardHeader><CardTitle><h2>Cadastros e configurações</h2></CardTitle><CardDescription>Crie os cadastros usados nos lançamentos e ajuste o fechamento dos cartões.</CardDescription></CardHeader><CardContent><div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">{settingsActions.filter(action => !["correctOpeningBalance", "allocateOpeningDebt"].includes(action)).map(action => <Button key={action} variant="outline" disabled={referencesLoading} onClick={() => setForm(action)}>{actionLabels[action]}</Button>)}</div><div className="mt-6 border-t pt-5"><h3 className="font-medium">Ajustes de abertura</h3><p className="mt-1 text-sm text-muted-foreground">Corrija o saldo cadastrado ou vincule a dívida inicial de um cartão à fatura.</p><div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap">{settingsActions.filter(action => ["correctOpeningBalance", "allocateOpeningDebt"].includes(action)).map(action => <Button key={action} variant="outline" disabled={referencesLoading} onClick={() => setForm(action)}>{actionLabels[action]}</Button>)}</div></div></CardContent></Card>}
          {section === "accounts" && (accountId ? <div className="grid gap-3 sm:gap-4">
            {selectedAccount || referencesLoading ? <>
              <div className="grid min-w-0 gap-0.5">
                <p className="text-sm text-muted-foreground">Saldo atual</p>
                {selectedAccount ? <>
                  <p className="text-xl font-medium tabular-nums [overflow-wrap:anywhere]">{formatCurrencyMinor(selectedAccount.balanceMinor, selectedAccount.currency)}</p>
                  <p className="text-xs text-muted-foreground">{accountTypeLabel(selectedAccount.type)}</p>
                </> : <div role="status"><span className="sr-only">Carregando saldo</span><Skeleton aria-hidden="true" className="h-7 w-32" /></div>}
              </div>
              <SpendingBreakdown donut={ExpenseDonutChart} key={accountId} accountId={accountId} period={reportPeriod(spendingRange)} reloadToken={reloadToken} />
            </> : <EmptyInline text="Conta não encontrada." />}
          </div> : <AccountSection loading={referencesLoading} references={references} />)}
          {section === "cards" && <CardSection loading={referencesLoading} references={references} />}
          {section === "entries" && <>
            <TransactionList key={entryCategory} initialCategoryId={entryCategory} loading={historyLoading} newTransactionIds={newTransactionIds} rows={historyUnavailable ? [] : references.transactions} unavailable={historyUnavailable} transactionActions={readOnly ? undefined : { correct: transaction => openTransactionAction("correct", transaction), reverse: transaction => openTransactionAction("reverse", transaction) }} />
            <ExpenseForecasts readOnly={readOnly} loading={historyLoading} forecasts={forecasts} references={references} setForm={setForm} onRealize={forecast => openForecastAction("realizeForecast", forecast)} onCancel={forecast => openForecastAction("cancelForecast", forecast)} />
          </>}
          {section === "statements" && <StatementSection readOnly={readOnly} loading={historyLoading} rows={references.statements} period={historyPeriod} onStatementAction={openStatementAction} onAdjust={() => { setMessage(""); setForm("statementAdjustment"); }} />}
          {section === "reports" && <div className="grid gap-3 sm:gap-4">
            {(!reportError || currentReport) && <ReportsScreen
              spending={{ period: reportPeriod(range), reloadToken }}
              commitments={<ReportCommitments statements={references.statements} forecasts={forecasts} loading={referencesLoading} />}
              series={currentAnalytics?.series ?? []} categories={currentAnalytics?.categories ?? []}
              analyticsLoading={analyticsLoading || (!currentAnalytics && !analyticsError)} analyticsUnavailable={!!analyticsError && !currentAnalytics}
              range={range} report={currentReport} reloadToken={reloadToken}
            />}
          </div>}
        </>}
    {form && !readOnly && (!dataError || hasData) && <CategoryCreationContext value={createInlineCategory}><ActionDialog investment={section === "investments"} loading={referencesLoading || (choosingPurchase && !purchaseHistory)} action={form} busy={busy} message={message} close={closeDialog} submit={submit} references={formReferences} selectedTransaction={selectedTransaction} selectedForecast={selectedForecast} initialStatementId={initialStatementId} setAction={action => { setSelectedForecast(null); setSelectedTransaction(null); setForm(action); }} pendingPreview={pendingPreview} pendingReverseReview={pendingReverseReview} pluggyDuplicate={duplicate && !duplicate.confirmed ? duplicate.matches : undefined} clearPreview={() => { setDuplicate(null); setPendingPreview(null); setPendingReverseReview(null); }} /></CategoryCreationContext>}
  </AppShell>;
}

function EmptyInline({ text }: { text: string }) { return <Empty><EmptyDescription>{text}</EmptyDescription></Empty>; }

type StatementRowAction = (action: "close" | "payment", statementId: string) => void;

function StatementSection({ rows, period, loading, readOnly, onStatementAction, onAdjust }: {
  rows: StatementOption[];
  period: DateRange;
  loading: boolean;
  readOnly: boolean;
  onStatementAction: StatementRowAction;
  onAdjust: () => void;
}) {
  const due = dueStatements(rows);
  const inPeriod = (row: StatementOption) => row.dueOn >= period.from && row.dueOn <= period.to;
  const groups = [
    { title: "Vencem no período", items: rows.filter(inPeriod) },
    { title: "Outras faturas pendentes", items: rows.filter(row => !inPeriod(row)) },
  ].filter(group => group.items.length > 0);
  return <Card className="gap-1">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle><h2>Faturas dos cartões</h2></CardTitle>
      {!readOnly && <Button variant="outline" disabled={loading} onClick={onAdjust}>Ajustar fatura</Button>}
    </CardHeader>
    <CardContent aria-busy={loading}>
      {loading ? <ListSkeleton rows={2} rowClassName="min-h-16" /> : !rows.length
        ? <p className="py-2 text-sm text-muted-foreground">Nenhuma fatura encontrada neste período.</p>
        : groups.map(({ title, items }) => <section key={title} aria-label={title} className="not-first:mt-4">
          {groups.length > 1 && <h3 className="text-sm text-muted-foreground">{title}</h3>}
          <ul className="divide-y divide-border">{items.map(row => {
          const action = readOnly ? null : row.status === "open" ? due.includes(row) ? "close" : null : canPayStatement(row) ? "payment" : null;
          const amount = row.creditBalanceMinor && BigInt(row.creditBalanceMinor) > 0n
            ? { label: "Crédito", minor: row.creditBalanceMinor }
            : row.remainingMinor !== undefined && BigInt(row.remainingMinor) > 0n
              ? { label: "A pagar", minor: row.remainingMinor }
              : row.billedMinor !== undefined ? { label: "Total", minor: row.billedMinor } : null;
          const dueDate = formatDate(row.dueOn);
          const currency = (minor: string) => formatCurrencyMinor(minor, row.currency);
          return <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(7rem,0.6fr)] items-start gap-3 py-3 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_8rem] sm:items-center sm:gap-x-4">
            <div className="grid min-w-0 gap-1">
              <p className="font-medium [overflow-wrap:anywhere]">{row.cardAccountName}</p>
              <p className={`text-xs ${row.status === "overdue" ? "text-destructive" : "text-muted-foreground"}`}>
                {row.status === "overdue" ? "Venceu em" : `${statementStatusLabel(row.status)} · Vence em`} <time dateTime={row.dueOn}>{dueDate}</time>
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere] empty:hidden">
                {row.billedMinor !== undefined && amount?.label !== "Total" && row.billedMinor !== amount?.minor && <span>Total {currency(row.billedMinor)}</span>}
                {row.paidMinor !== undefined && row.paidMinor !== "0" && <span>Pago {currency(row.paidMinor)}</span>}
                {row.openingDebtMinor && BigInt(row.openingDebtMinor) > 0n && <span>Dívida inicial {currency(row.openingDebtMinor)}</span>}
              </div>
            </div>
            <div className="grid min-w-0 gap-2 text-right sm:contents">
              <div className="text-right">{amount && <>
                <p className="text-xs text-muted-foreground">{amount.label}</p>
                <p className="font-medium tabular-nums [overflow-wrap:anywhere]">{currency(amount.minor)}</p>
              </>}</div>
              {action && <Button type="button" variant="outline" className="justify-self-end" onClick={() => onStatementAction(action, row.id)} aria-label={`${actionLabels[action]} de ${row.cardAccountName} com vencimento em ${dueDate}`}>
                {actionLabels[action]}
              </Button>}
            </div>
          </li>;
        })}</ul></section>)}
    </CardContent>
  </Card>;
}

function AccountSection({ references, loading }: { references: References; loading: boolean }) {
  const { accountHref } = useWorkspaceClient();
  const institutions = new Map(references.institutions.map(item => [item.id, item.name]));
  const accounts = references.accounts.filter(account => account.type !== "credit_card");
  return <Card className="gap-1">
    <CardHeader><CardTitle><h2>Suas contas</h2></CardTitle></CardHeader>
    <CardContent aria-busy={loading}>{loading ? <ListSkeleton /> : !accounts.length ? <EmptyRegistration text="Nenhuma conta cadastrada." action="Cadastrar conta" /> : <ul className="divide-y divide-border">
      {accounts.map(account => <li key={account.id} className="relative flex min-w-0 items-center gap-x-3 py-3">
        <div className="min-w-0 flex-1">
          {/* The link covers the row, so the whole line opens the account. */}
          <Link href={accountHref(account.id)} className="text-sm font-medium underline-offset-4 [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline">{account.name}</Link>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[institutions.get(account.institutionId ?? ""), accountTypeLabel(account.type)].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`max-w-[55%] text-right font-medium tabular-nums [overflow-wrap:anywhere] ${BigInt(account.balanceMinor) < 0n ? "text-destructive" : ""}`}>{formatCurrencyMinor(account.balanceMinor, account.currency)}</span>
        <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </li>)}
    </ul>}</CardContent>
  </Card>;
}

function CardSection({ references, loading }: { references: References; loading: boolean }) {
  const cards = references.accounts.filter(account => account.type === "credit_card");
  const pending = references.statements.filter(statement => BigInt(statement.remainingMinor ?? "0") > 0n);
  const next = dueStatements(pending).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return <Card className="gap-1">
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-3"><CardTitle><h2>Seus cartões</h2></CardTitle>{(loading || cards.length > 0) && <Link href="/statements" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Ver faturas <ArrowRightIcon aria-hidden="true" className="size-3.5" /></Link>}</CardHeader>
    <CardContent aria-busy={loading}>{loading ? <ListSkeleton /> : !cards.length ? <EmptyRegistration text="Nenhum cartão cadastrado." action="Cadastrar cartão" /> : <ul className="divide-y divide-border">
      {cards.map(card => {
        const statement = next.find(item => item.cardAccountId === card.id);
        const balance = BigInt(card.balanceMinor);
        const used = balance < 0n ? -balance : 0n;
        const available = card.availableCreditMinor == null ? null : BigInt(card.availableCreditMinor);
        const limit = available === null ? null : available - balance;
        const usedShare = limit !== null && limit > 0n ? Number(used * 1000n / limit) / 10 : null;
        const money = (minor: bigint | string) => formatCurrencyMinor(minor.toString(), card.currency);
        return <li key={card.id} className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] md:items-start md:gap-6">
          <div className="min-w-0">
            <p className="font-medium [overflow-wrap:anywhere]">{card.name}</p>
            <p className="text-xs tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{balance > 0n ? `Crédito de ${money(balance)}` : `Dívida total ${money(used)}`}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{statement ? <>{statement.status === "overdue" ? "Fatura venceu em" : "Fatura vence em"} <time dateTime={statement.dueOn}>{formatDate(statement.dueOn)}</time></> : "Sem fatura a pagar"}</p>
            {statement && <p className={`font-medium tabular-nums [overflow-wrap:anywhere] ${statement.status === "overdue" ? "text-destructive" : ""}`}>{money(statement.remainingMinor ?? "0")}</p>}
          </div>
          <div className="grid min-w-0 gap-1.5 text-xs tabular-nums text-muted-foreground">
            {available === null || limit === null ? <p>Limite não definido</p> : <>
              <p className="flex flex-wrap justify-between gap-x-3"><span>Disponível <span className={available < 0n ? "text-destructive" : "text-foreground"}>{money(available)}</span></span><span>Limite {money(limit)}</span></p>
              {usedShare !== null && <div role="meter" aria-label={`Limite usado de ${card.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, usedShare)} className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className={`h-full rounded-full ${usedShare >= 100 ? "bg-destructive" : "bg-chart-1"}`} style={{ width: `${Math.min(100, usedShare)}%` }} />
              </div>}
            </>}
          </div>
        </li>;
      })}
    </ul>}</CardContent>
  </Card>;
}

function EmptyRegistration({ text, action }: { text: string; action: string }) {
  return <Empty><EmptyDescription>{text}</EmptyDescription><Link href="/settings" className={buttonVariants({ variant: "outline", className: "mt-3" })}>{action}</Link></Empty>;
}

function ExpenseForecasts({ readOnly, forecasts, references, setForm, onRealize, onCancel, loading = false }: { readOnly: boolean; loading?: boolean; forecasts: ExpenseForecastOption[]; references: References; setForm: (action: Action) => void; onRealize: (forecast: ExpenseForecastOption) => void; onCancel: (forecast: ExpenseForecastOption) => void }) {
  const groups = ([["projected", "Pendentes"], ["realized", "Pagas"], ["cancelled", "Canceladas"]] as const).map(([status, title]) => ({
    status, title, items: forecasts.filter(forecast => forecast.status === status).sort((a, b) => a.expectedOn.localeCompare(b.expectedOn)),
  })).filter(group => group.items.length > 0);
  return <Card id="previsoes" className="mt-6 scroll-mt-20">
    <CardHeader className="flex flex-wrap items-start justify-between gap-4">
      <div className="grid gap-1"><CardTitle><h2>Despesas previstas</h2></CardTitle><CardDescription>Entram no saldo quando você marcar como paga.</CardDescription></div>
      {!readOnly && <Button variant="outline" disabled={loading} onClick={() => setForm("forecast")}>Nova despesa prevista</Button>}
    </CardHeader>
    <CardContent className="grid gap-5" aria-busy={loading}>
      {loading ? <ListSkeleton rows={1} /> : !groups.length ? <p className="text-sm text-muted-foreground">Nenhuma despesa prevista neste período.</p> : groups.map(({ status, title, items }) => <section key={status} aria-labelledby={`forecast-${status}`}>
        <h3 id={`forecast-${status}`} className="text-sm text-muted-foreground">{title}</h3>
        <ul className="divide-y divide-border">{items.map(forecast => {
          const account = references.accounts.find(item => item.id === forecast.accountId);
          const category = references.categories.find(item => item.id === forecast.categoryId);
          return <li key={forecast.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{forecast.description}</p>
              <p className="mt-1 text-xs text-muted-foreground">{formatDate(forecast.expectedOn)} · {account?.name ?? "Conta"} · {category?.name ?? "Sem categoria"}</p>
              {forecast.realizedTransactionId && <a className="inline-flex min-h-11 items-center text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" href={`/entries#transaction-${forecast.realizedTransactionId}`}>Ver lançamento</a>}
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-3">
              <span className="break-words text-sm font-medium tabular-nums">{formatCurrencyMinor(forecast.amountMinor, forecast.currency)}</span>
              {status === "projected" && !readOnly && <div className="flex gap-2"><Button variant="outline" onClick={() => onRealize(forecast)}>{actionLabels.realizeForecast}</Button><Button variant="ghost" onClick={() => onCancel(forecast)}>Cancelar</Button></div>}
            </div>
          </li>;
        })}</ul>
      </section>)}
    </CardContent>
  </Card>;
}
