import assert from "node:assert/strict";
import type { CreateAccountCommand } from "./index.js";
import { DomainError, FinanceService } from "./index.js";
import { MemoryRepository } from "./memory.js";

export const entered = { occurredOn: "2026-10-25", description: "Compra", source: "manual" as const, reviewStatus: "confirmed" as const };
export const audit = { actor: "owner", source: "manual" as const };

/** An empty ledger whose builders fill in what a test does not care about. */
export function openLedger() {
  const repository = new MemoryRepository(), service = new FinanceService(repository);
  let sequence = 0;
  const key = () => `ledger-${++sequence}`;
  const account = (type: CreateAccountCommand["type"], values: Partial<CreateAccountCommand> = {}) => service.createAccount({
    name: type, type, currency: "BRL", openingBalanceMinor: 100000n, openingDate: "2026-01-01", institutionId: null, ...values,
  }, key());
  const cardSettings = { creditLimitMinor: 100000n, closingDay: 20, dueDay: 28, billingTimezone: "America/Sao_Paulo", billingMode: "manual" as const };
  const card = (values: Partial<CreateAccountCommand> = {}) => account("credit_card", { openingBalanceMinor: 0n, cardSettings, ...values });
  const category = (name: string, type: "income" | "expense" = "expense") => service.createCategory({ name, type, parentId: null }, key());
  const broker = async (values: Partial<CreateAccountCommand> = {}) =>
    account("investment", { institutionId: await service.createInstitution({ name: "Corretora" }, key()), openingBalanceMinor: 0n, ...values });
  const expense = (accountId: string, amountMinor: string, categoryId: string | null = null, occurredOn = entered.occurredOn) => service.createExpense({
    ...entered, occurredOn, accountId, amountMinor, paymentMethod: "pix", allocations: [{ categoryId, amountMinor }],
  }, key());
  const purchase = (cardAccountId: string, totalAmountMinor: string, occurredOn = entered.occurredOn, installmentCount = 1) => service.createCreditPurchase({
    ...entered, occurredOn, cardAccountId, totalAmountMinor, installmentCount, allocations: [{ categoryId: null, amountMinor: totalAmountMinor }],
  }, key());

  /** Every case must fail with its own code, and none may leave a record behind. */
  async function refuses(cases: Array<[label: string, code: DomainError["code"], work: () => Promise<unknown>]>) {
    const rows = () => ({
      accounts: [...repository.accounts.values()], transactions: [...repository.transactions.values()], entries: repository.entries, items: repository.items,
      payments: repository.payments, statements: [...repository.statements.values()], positions: repository.positions, events: repository.events,
      revisions: repository.revisions, forecasts: [...repository.forecasts.values()], settings: [...repository.settings.values()],
    });
    const before = structuredClone(rows());
    for (const [label, code, work] of cases) {
      await assert.rejects(work, error => {
        assert.ok(error instanceof DomainError, `${label}: ${error}`);
        assert.equal(error.code, code, `${label}: ${error.message}`);
        return true;
      }, label);
      assert.deepEqual(rows(), before, `${label}: nada pode ser gravado`);
    }
  }
  return { repository, service, key, account, card, cardSettings, category, broker, expense, purchase, refuses };
}
