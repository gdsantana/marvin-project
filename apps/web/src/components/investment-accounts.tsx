"use client";

import type { InvestmentSummary } from "@finance/contracts";
import { NativeSelect } from "@/components/ui/native-select";
import type { References } from "./workspace-types";

export function investmentAccounts(investment: InvestmentSummary, references: Pick<References, "accounts" | "institutions">) {
  const institutions = new Map(references.institutions.map(item => [item.id, item.name]));
  const brokers = new Map(references.accounts.map(item => [item.id, institutions.get(item.institutionId ?? "")]));
  return investment.accounts.map(account => {
    const broker = brokers.get(account.accountId);
    const label = broker ? `${broker} · ${account.name}` : account.name;
    const ambiguous = !broker || investment.accounts.some(other => other.accountId !== account.accountId
      && other.name === account.name && brokers.get(other.accountId) === broker);
    return { ...account, name: ambiguous ? `${label} · ${account.accountId.slice(0, 8)}` : label };
  });
}

export type InvestmentReferences = Pick<References, "accounts" | "institutions" | "categories">;

export function InvestmentAccountFilter({ investment, references, value, onChange }: {
  investment?: InvestmentSummary; references: InvestmentReferences; value: string; onChange: (id: string) => void;
}) {
  const accounts = investment ? investmentAccounts(investment, references) : [];
  return <NativeSelect aria-label="Conta de investimento" value={value} disabled={!accounts.length}
    className="min-w-0 flex-1 lg:w-44 lg:flex-none max-[379px]:[&>select]:pr-6 max-[379px]:[&>select]:pl-1.5 max-[379px]:[&>svg]:right-1.5 [&>select]:bg-transparent"
    onChange={event => onChange(event.target.value)}>
    <option value="">Todas as contas</option>
    {accounts.map(account => <option key={account.accountId} value={account.accountId}>{account.name}</option>)}
  </NativeSelect>;
}
