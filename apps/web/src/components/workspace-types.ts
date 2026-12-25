import type { AccountWithBalance, CategoryResponse, InstitutionResponse, MonthlySummary, StatementDetail, TransactionResponse } from "@finance/contracts";
export type Section = "settings" | "overview" | "accounts" | "investments" | "cards" | "entries" | "statements" | "reports";
export type Action = "institution" | "account" | "correctOpeningBalance" | "allocateOpeningDebt" | "configureCard" | "category" | "income" | "expense" | "transfer" | "purchase" | "cashback" | "refund" | "payment" | "statementAdjustment" | "close" | "forecast" | "realizeForecast" | "cancelForecast" | "correct" | "reverse";
export type AccountOption = Pick<AccountWithBalance, "id" | "name" | "type" | "currency" | "balanceMinor"> & Partial<Pick<AccountWithBalance, "institutionId" | "availableCreditMinor" | "openingBalanceMinor" | "isArchived" | "hasUnallocatedOpeningDebt">>;
export type CategoryOption = Pick<CategoryResponse, "id" | "name" | "type" | "isArchived"> & Partial<Pick<CategoryResponse, "parentId">>;
export type TransactionOption = Pick<TransactionResponse, "id" | "description" | "kind" | "occurredOn"> & Partial<Omit<TransactionResponse, "id" | "description" | "kind" | "occurredOn">>;
export type ExpenseForecastOption = import("@finance/contracts").CreateExpenseForecastInput & { id: string; currency: string; status: "projected" | "realized" | "cancelled"; realizedTransactionId: string | null; createdAt: string };
export type StatementOption = Pick<StatementDetail, "id" | "cardAccountId" | "cardAccountName" | "currency" | "dueOn" | "status"> & Partial<Pick<StatementDetail, "closingOn" | "remainingMinor" | "billedMinor" | "paidMinor" | "items" | "creditBalanceMinor" | "openingDebtMinor">>;
export type References = { accounts: AccountOption[]; categories: CategoryOption[]; transactions: TransactionOption[]; statements: StatementOption[]; openingDebtTargets?: StatementOption[]; institutions: Pick<InstitutionResponse, "id" | "name">[] };
export type ReportData = MonthlySummary;

export function canPayStatement(statement: StatementOption) {
  return statement.status !== "open" && statement.status !== "paid" && BigInt(statement.remainingMinor ?? "0") > 0n;
}

/** Statements that need attention now: every closed one and the current open one of each card. */
export function dueStatements<T extends Pick<StatementOption, "cardAccountId" | "dueOn" | "status">>(statements: T[]) {
  const current = new Map<string, T>();
  for (const statement of statements) {
    if (statement.status !== "open") continue;
    const earliest = current.get(statement.cardAccountId);
    if (!earliest || statement.dueOn < earliest.dueOn) current.set(statement.cardAccountId, statement);
  }
  return statements.filter(statement => statement.status !== "open" || current.get(statement.cardAccountId) === statement);
}

export function accountTypeLabel(type: string) {
  const labels: Record<string, string> = {
    checking: "Conta corrente", savings: "Poupança", cash: "Dinheiro", investment: "Conta de investimento", credit_card: "Cartão de crédito",
  };
  return labels[type] ?? "Conta";
}

export function openingDebtMoveTargets(statements: StatementOption[], source: StatementOption) {
  return statements.filter(statement => statement.cardAccountId === source.cardAccountId && statement.paidMinor === "0"
    && source.closingOn && statement.closingOn && statement.closingOn < source.closingOn);
}

export function openingDebtCards({ accounts, statements, openingDebtTargets = [] }: References) {
  return accounts.filter(account => account.hasUnallocatedOpeningDebt || (account.type === "credit_card" && !account.isArchived
    && statements.some(source => source.cardAccountId === account.id && source.status === "open"
      && source.openingDebtMinor && source.paidMinor === "0" && openingDebtMoveTargets([...statements, ...openingDebtTargets], source).length > 0)));
}

export const actionLabels: Record<Action, string> = {
  allocateOpeningDebt: "Vínculo da dívida inicial",
  correctOpeningBalance: "Corrigir saldo inicial", institution: "Nova instituição", account: "Nova conta ou cartão", configureCard: "Configurar cartão", category: "Nova categoria", income: "Registrar receita", expense: "Registrar despesa", transfer: "Transferir entre contas", purchase: "Compra no cartão de crédito", cashback: "Registrar cashback", refund: "Registrar reembolso", statementAdjustment: "Ajustar fatura", payment: "Pagar fatura", close: "Fechar fatura", forecast: "Nova despesa prevista", realizeForecast: "Marcar como paga", cancelForecast: "Cancelar despesa prevista", correct: "Corrigir lançamento", reverse: "Cancelar lançamento",
};
export const primaryActionGroups: { label: string; actions: Action[] }[] = [
  { label: "Transações", actions: ["income", "expense", "transfer", "purchase", "cashback", "refund"] },
  { label: "Faturas", actions: ["payment", "statementAdjustment", "close"] },
  { label: "Despesas previstas", actions: ["forecast"] },
];
export const primaryActions = primaryActionGroups.flatMap(group => group.actions);


export const settingsActions: Action[] = ["institution", "account", "correctOpeningBalance", "allocateOpeningDebt", "configureCard", "category"];

export function statementStatusLabel(status: StatementOption["status"]) {
  return {
    open: "Aberta",
    closed: "Fechada",
    paid: "Quitada",
    partially_paid: "Parcialmente paga",
    overdue: "Vencida",
  }[status];
}
