import type { PluggySnapshot } from "@finance/contracts";
import { isSettledPluggyMovement } from "./pluggy-reconciliation.js";

export function summarizePluggyOverview(snapshot: Pick<PluggySnapshot, "from" | "to" | "accounts" | "connections">): NonNullable<PluggySnapshot["overview"]> {
  const excluded = new Set(snapshot.connections.filter(connection =>
    connection.status === "expired" || connection.status === "unavailable").map(connection => connection.id));
  const accounts = snapshot.accounts.filter(account => account.coverage !== "unavailable" && !excluded.has(account.connectionId));
  const categories = new Map<string | null, bigint>();
  const daily = new Map<string, { income: bigint; expense: bigint }>();
  let income = 0n;
  let expense = 0n;
  let lastDay = "";
  for (const account of accounts) {
    for (const movement of account.transactions) {
      const day = movement.bookedOn ?? movement.occurredOn;
      if (!isSettledPluggyMovement(movement) || !day || day < snapshot.from || day > snapshot.to) continue;
      const amount = BigInt(movement.amountMinor);
      const isExpense = movement.kind === "expense" || movement.kind === "credit_purchase" || movement.kind === "installment";
      const incoming = movement.kind === "income" && amount > 0n ? amount : 0n;
      const spending = isExpense && amount < 0n || movement.kind === "refund" && amount > 0n ? -amount : 0n;
      if (incoming === 0n && spending === 0n) continue;
      income += incoming;
      expense += spending;
      const previous = daily.get(day) ?? { income: 0n, expense: 0n };
      daily.set(day, { income: previous.income + incoming, expense: previous.expense + spending });
      if (spending !== 0n) {
        const name = movement.category ?? null;
        categories.set(name, (categories.get(name) ?? 0n) + spending);
      }
      if (day > lastDay) lastDay = day;
    }
  }

  const series: NonNullable<PluggySnapshot["overview"]>["daily"] = [];
  const cursor = new Date(`${snapshot.from}T00:00:00Z`);
  while (lastDay && cursor.toISOString().slice(0, 10) <= lastDay) {
    const day = cursor.toISOString().slice(0, 10);
    const totals = daily.get(day);
    series.push({ day, incomeMinor: String(totals?.income ?? 0n), expenseMinor: String(totals?.expense ?? 0n) });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  const balances = accounts.flatMap(account => account.balanceMinor === null ? [] : [BigInt(account.balanceMinor)]);
  return {
    balanceMinor: balances.length ? String(balances.reduce((sum, balance) => sum + balance, 0n)) : null,
    incomeMinor: String(income),
    expenseMinor: String(expense),
    resultMinor: String(income - expense),
    daily: series,
    categories: [...categories].map(([name, expenseMinor]) => ({ name, expenseMinor: String(expenseMinor) })),
  };
}
