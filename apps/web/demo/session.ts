import { dashboardPreferencesUpdateSchema, defaultDashboardPreferences } from "@finance/contracts";
import { addMonths, FinanceService } from "@finance/domain";
import { MemoryRepository } from "@finance/domain/memory";
import { formatCurrencyMinor, formatDate, reportPeriod, todayCivil } from "../src/components/finance-format";
import type { WorkspaceClient } from "../src/components/workspace-client";
import { apiError } from "../src/lib/api-errors";
import { financeMutation, financeQuery } from "../src/lib/finance-api";
import { seed } from "./seed";

export const prompts = {
  supermarket: "Gastei R$ 150 no supermercado.",
  food: "Quanto gastei com alimentação neste mês?",
  bill: "Qual é o valor da minha próxima fatura?",
  installments: "Registre uma compra de R$ 1.200 em 6 parcelas.",
  summary: "Faça um resumo da minha situação financeira.",
};
export type Prompt = keyof typeof prompts;
const money = (amount = "0") => formatCurrencyMinor(amount, "BRL");

export async function createDemo(now = new Date()) {
  const service = new FinanceService(new MemoryRepository());
  const today = todayCivil(now);
  const { checking, card, food, shopping } = await seed(service, today);
  let preferences = defaultDashboardPreferences;
  const listeners = new Set<() => void>();

  const client: WorkspaceClient = {
    localDemo: true,
    accountHref: id => "/accounts?account=" + encodeURIComponent(id),
    exit: () => window.location.assign("/"),
    subscribe(refresh) {
      listeners.add(refresh);
      return () => listeners.delete(refresh);
    },
    async request(path, { method = "GET", body, headers, signal } = {}) {
      signal?.throwIfAborted();
      if (path === "/api/auth/session" && method === "GET") {
        return Response.json({ ok: true, data: { authenticated: true, dashboardPreferences: preferences } });
      }
      let raw: unknown;
      try { if (body) raw = JSON.parse(String(body)); }
      catch { return apiError("INVALID_JSON", "Corpo JSON inválido.", 400); }
      if (path === "/api/auth/preferences" && method === "PATCH") {
        const update = dashboardPreferencesUpdateSchema.safeParse(raw);
        if (!update.success) return apiError("VALIDATION_ERROR", "Confira os campos informados.", 400);
        preferences = { ...preferences, ...update.data };
        return Response.json({ ok: true, data: preferences });
      }
      if (path.startsWith("/api/v1/")) {
        const url = new URL(path, "https://demo.invalid");
        const route = url.pathname.slice("/api/v1/".length);
        if (method === "GET") return financeQuery(service, route, url);
        if (method === "POST") {
          const response = await financeMutation(service, route, raw, new Headers(headers), "web");
          if (response.ok && route.startsWith("investments/") && !route.endsWith("/preview")) listeners.forEach(refresh => refresh());
          return response;
        }
      }
      return apiError("NOT_FOUND", "Operação indisponível na demo.", 404);
    },
  };

  async function ask(prompt: Prompt, key: string) {
    const { from, to } = reportPeriod("month", now);
    if (prompt === "food") {
      const row = (await service.categoryReport(from, to)).find(item => item.categoryId === food);
      return { text: `Neste mês, você gastou ${money(row?.expenseMinor)} com alimentação.`, href: "/reports", label: "Ver relatórios" };
    }
    if (prompt === "bill") {
      const bills = await service.statementForecast(today, addMonths(today, 12, 31), true);
      const bill = bills.BRL?.find(item => item.dueOn >= today && BigInt(item.remainingMinor) > 0n);
      const text = bill
        ? `A próxima fatura do cartão ${(await service.statementDetail(bill.statementId)).cardAccountName} vence em ${formatDate(bill.dueOn)}. Faltam pagar ${money(bill.remainingMinor)}.`
        : "Você não tem faturas a vencer.";
      return { text, href: "/statements", label: "Ver faturas" };
    }
    if (prompt === "summary") {
      const totals = await service.monthlySummary(from, to);
      return { text: `Neste mês, suas receitas somam ${money(totals.incomeMinorByCurrency.BRL)} e suas despesas, ${money(totals.expenseMinorByCurrency.BRL)}. Saldo total de ${money(totals.balancesByCurrency.BRL)}.`, href: "/", label: "Ver painel" };
    }
    const expense = prompt === "supermarket";
    const payload = expense
      ? { description: "Supermercado", accountId: checking, paymentMethod: "debit", amountMinor: "15000", allocations: [{ categoryId: food, amountMinor: "15000" }] }
      : { description: "Compra parcelada", cardAccountId: card, totalAmountMinor: "120000", installmentCount: 6, allocations: [{ categoryId: shopping, amountMinor: "120000" }] };
    const response = await financeMutation(service, expense ? "transactions/expense" : "transactions/credit-purchase",
      { ...payload, source: "hermes", occurredOn: today }, new Headers({ "idempotency-key": key }), "mcp");
    if (!response.ok) return { text: (await response.json()).error.message as string };
    listeners.forEach(refresh => refresh());
    return expense
      ? { text: "Registrei R$ 150,00 em Alimentação no débito da Conta Nubank.", href: "/entries", label: "Ver transações" }
      : { text: "Registrei a compra no Nubank em 6 parcelas de R$ 200,00.", href: "/statements", label: "Ver faturas" };
  }
  return { client, ask };
}

export type Demo = Awaited<ReturnType<typeof createDemo>>;
