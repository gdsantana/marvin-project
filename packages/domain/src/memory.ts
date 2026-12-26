import type { InvestmentAsset, LotEvent, ReserveSettings } from "@finance/contracts";
import {
  DomainError,
  type Account, type Allocation, type Entry, type FinanceRepository, type Statement,
  type StatementItem, type StatementPayment, type Transaction, type TransactionContext,
  type ExpenseForecast, type StoredInvestmentPosition, type TransactionRevision, type CardSettings,
} from "./index.js";


export class MemoryRepository implements FinanceRepository {
  institutions = new Map<string, { id: string; name: string; isArchived: boolean }>();
  accounts = new Map<string, Account>(); categories = new Map<string, { id: string; type: "income" | "expense"; isArchived: boolean; name: string; parentId: string | null }>();
  transactions = new Map<string, Transaction>(); entries: Entry[] = []; allocations: Allocation[] = [];
  reserve: ReserveSettings = { version: null, goalMinor: null, essentialCategoryIds: [] };
  assets: InvestmentAsset[] = [];
  events: LotEvent[] = [];
  positions: StoredInvestmentPosition[] = [];
  forecasts = new Map<string, ExpenseForecast>(); revisions: TransactionRevision[] = [];
  settings = new Map<string, CardSettings & { accountId: string }>();
  statements = new Map<string, Statement>(); items: StatementItem[] = []; plans = new Map<string, { id: string; purchaseTransactionId: string; totalAmountMinor: bigint; installmentCount: number }>(); payments: StatementPayment[] = [];
  idempotency = new Map<string, { payload: string; result: unknown | null }>();
  transactionCount = 0;
  reportingLoadCount = 0;

  // The demo shares one repository between the panel and Hermes. Serialize snapshots and idempotency claims.
  private pending = Promise.resolve();

  transaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    const result = this.pending.then(() => this.runTransaction(work));
    this.pending = result.then(() => {}, () => {});
    return result;
  }

  private async runTransaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    this.transactionCount++;
    const snapshot = { assets: [...this.assets], events: [...this.events], reserve: this.reserve, positions: [...this.positions], institutions: new Map(this.institutions), accounts: new Map(this.accounts), categories: new Map(this.categories), transactions: new Map(this.transactions), entries: [...this.entries], allocations: [...this.allocations], forecasts: new Map(this.forecasts), revisions: [...this.revisions], settings: new Map(this.settings), statements: new Map(this.statements), items: [...this.items], plans: new Map(this.plans), payments: [...this.payments], idempotency: new Map([...this.idempotency].map(([key, value]) => [key, { ...value }])) };
    const tx: TransactionContext = {
      investments: {
        assets: async () => this.assets,
        addAsset: async asset => { this.assets.push(asset); },
        events: async (accountId, through) => this.events.filter(row => (!accountId || row.accountId === accountId) && (!through || row.on <= through)),
        append: async event => { this.events.push(event); },
      },
      reserveSettings: {
        get: async () => this.reserve,
        insert: async (input, version) => {
          if (this.reserve.version !== input.version) throw new DomainError("CONFLICT", "Versão desatualizada");
          this.reserve = { ...input, version };
        },
      },
      investmentPositions: {
        latest: async to => this.positions.filter(row => row.referenceOn <= to && !this.positions.some(other => other.replacesId === row.id))
          .sort((a, b) => a.referenceOn.localeCompare(b.referenceOn)),
        list: async accountId => this.positions.filter(row => row.accountId === accountId && !this.positions.some(other => other.replacesId === row.id)),
        insert: async position => { this.positions.push(position); },
      },
      institutions: { get: async id => this.institutions.get(id) ?? null, save: async value => { this.institutions.set(value.id, value); }, list: async () => [...this.institutions.values()] },
      accounts: {
        correctOpeningBalance: async (id, openingBalanceMinor) => { const account = this.accounts.get(id)!; this.accounts.set(id, { ...account, openingBalanceMinor }); },
        get: async id => this.accounts.get(id) ?? null, save: async account => { this.accounts.set(account.id, account); }, list: async () => [...this.accounts.values()],
        balance: async (id, through) => this.entries.filter(entry => entry.accountId === id && (!through || (this.transactions.get(entry.transactionId)?.occurredOn ?? "9999-12-31") <= through)).reduce((total, entry) => total + entry.amountMinor, 0n),
        balances: async through => {
          const balances = new Map<string, bigint>();
          for (const entry of this.entries) if (!through || this.transactions.get(entry.transactionId)!.occurredOn <= through) balances.set(entry.accountId, (balances.get(entry.accountId) ?? 0n) + entry.amountMinor);
          return balances;
        },
      },
      categories: { get: async id => this.categories.get(id) ?? null, save: async category => { this.categories.set(category.id, category); }, list: async () => [...this.categories.values()] },
      transactions: {
        save: async transaction => { this.transactions.set(transaction.id, transaction); }, get: async id => this.transactions.get(id) ?? null,
        list: async (from, to) => [...this.transactions.values()].filter(transaction => transaction.occurredOn >= from && transaction.occurredOn <= to)
          .reverse().sort((a, b) => b.occurredOn.localeCompare(a.occurredOn)),
        listRelated: async id => [...this.transactions.values()].filter(row => row.relatedTransactionId === id && (row.kind === "adjustment" || row.kind === "refund")),
        findByIdempotency: async key => { const item = [...this.transactions.values()].find(transaction => transaction.idempotencyKey === key); return item ? { transaction: item, payload: null } : null; },
      },
      entries: {
        add: async entry => { const result = { ...entry, id: crypto.randomUUID() }; this.entries.push(result); return result; },
        listByAccount: async (id, through) => this.entries.filter(entry => entry.accountId === id && (!through || (this.transactions.get(entry.transactionId)?.occurredOn ?? "9999-12-31") <= through)),
        listByTransaction: async id => this.entries.filter(entry => entry.transactionId === id),
      },
      allocations: {
        addMany: async values => { const result = values.map(value => ({ ...value, id: crypto.randomUUID() })); this.allocations.push(...result); return result; },
        listByTransaction: async id => this.allocations.filter(allocation => allocation.transactionId === id),
      },
      forecasts: {
        save: async forecast => { this.forecasts.set(forecast.id, forecast); },
        get: async id => this.forecasts.get(id) ?? null,
        list: async (from, to, currency) => [...this.forecasts.values()].filter(item => item.expectedOn >= from && item.expectedOn <= to && (!currency || item.currency === currency)),
      },
      revisions: {
        add: async revision => { this.revisions.push(revision); },
        listByTransaction: async id => this.revisions.filter(revision => revision.transactionId === id),
      },
      cards: {
        getSettings: async id => this.settings.get(id) ?? null,
        listSettings: async () => [...this.settings.values()],
        listReportingCards: async id => [...this.settings.values()].filter(settings => settings.reportingAccountId === id).map(settings => settings.accountId),
        saveSettings: async settings => {
          const reportingAccountId = settings.reportingAccountId === undefined ? this.settings.get(settings.accountId)?.reportingAccountId ?? null : settings.reportingAccountId;
          this.settings.set(settings.accountId, { ...settings, reportingAccountId });
        },
      },
      statements: {
        get: async id => this.statements.get(id) ?? null,
        findByClosingDate: async (card, closing) => [...this.statements.values()].find(statement => statement.cardAccountId === card && statement.closingOn === closing) ?? null,
        list: async card => [...this.statements.values()].filter(statement => statement.cardAccountId === card),
        save: async statement => { this.statements.set(statement.id, statement); },
        openingDebtCards: async () => [...this.statements.values()].filter(statement => statement.openingDebtMinor != null).map(statement => statement.cardAccountId),
        totals: async () => [...this.statements.values()].map(statement => {
          const items = this.items.filter(row => row.statementId === statement.id), payments = this.payments.filter(row => row.statementId === statement.id);
          return { ...statement, itemCount: items.length, itemsMinor: items.reduce((sum, row) => sum + row.amountMinor, 0n), paymentCount: payments.length, paidMinor: payments.reduce((sum, row) => sum + row.amountMinor, 0n) };
        }),
        details: async ids => ({ items: this.items.filter(row => ids.includes(row.statementId)), payments: this.payments.filter(row => ids.includes(row.statementId)) }),
        setOpeningDebt: async (id, openingDebtMinor) => { this.statements.set(id, { ...this.statements.get(id)!, openingDebtMinor }); },
        addItems: async values => { const result = values.map(value => ({ ...value, id: crypto.randomUUID() })); this.items.push(...result); return result; },
        items: async id => this.items.filter(item => item.statementId === id),
      },
      installmentPlans: { save: async plan => { this.plans.set(plan.id, plan); }, getByPurchase: async id => [...this.plans.values()].find(plan => plan.purchaseTransactionId === id) ?? null },
      payments: {
        save: async payment => { this.payments.push(payment); }, list: async statementId => this.payments.filter(payment => payment.statementId === statementId),
        findByTransfer: async id => this.payments.filter(payment => payment.transferTransactionId === id),
      },
      idempotency: {
        claim: async (key, payload) => {
          const serialized = JSON.stringify(payload); const existing = this.idempotency.get(key);
          if (existing && existing.payload !== serialized) throw new DomainError("IDEMPOTENCY_CONFLICT", "Chave reutilizada com payload divergente");
          if (existing) return { replayed: true, result: existing.result };
          this.idempotency.set(key, { payload: serialized, result: null }); return { replayed: false, result: null };
        },
        complete: async (key, result) => { const entry = this.idempotency.get(key)!; entry.result = result; },
      },
      reporting: {
        load: async ({ from, to }) => {
          this.reportingLoadCount++;
          const reversed = new Set([...this.transactions.values()].filter(row => row.kind === "adjustment").map(row => row.relatedTransactionId));
          const transactions = [...this.transactions.values()].filter(row => row.occurredOn >= from && row.occurredOn <= to).map(row => ({ ...row, isReversed: reversed.has(row.id) }));
          const ids = new Set(transactions.map(row => row.id));
          return {
            transactions, entries: this.entries.filter(row => ids.has(row.transactionId)), allocations: this.allocations.filter(row => ids.has(row.transactionId)),
            revisions: this.revisions.filter(row => row.allocations !== null && ids.has(row.transactionId)),
            movements: this.entries.map(row => ({ accountId: row.accountId, amountMinor: row.amountMinor, occurredOn: this.transactions.get(row.transactionId)!.occurredOn })).filter(row => row.occurredOn <= to),
            accounts: [...this.accounts.values()], categories: [...this.categories.values()],
          };
        },
      },
      history: {
        load: async selection => {
          const related = [...this.transactions.values()].filter(row => row.kind === "adjustment" || row.kind === "refund");
          let transactions = "ids" in selection ? selection.ids.flatMap(id => this.transactions.get(id) ?? [])
            : await tx.transactions.list(selection.from, selection.to);
          if (!("ids" in selection)) {
            const { accountId, latest } = selection;
            if (accountId) transactions = transactions.filter(row => this.entries.some(entry => entry.transactionId === row.id && entry.accountId === accountId));
            if (latest !== undefined) transactions = transactions.filter(row => !(row.kind === "adjustment" && row.relatedTransactionId)
              && !related.some(item => item.kind === "adjustment" && item.relatedTransactionId === row.id)).slice(0, latest);
          }
          const ids = new Set(transactions.map(row => row.id)), selected = (row: { transactionId: string }) => ids.has(row.transactionId);
          return {
            transactions, entries: this.entries.filter(selected), allocations: this.allocations.filter(selected), revisions: this.revisions.filter(selected),
            related: related.filter(row => row.relatedTransactionId && ids.has(row.relatedTransactionId)),
            committedIds: [...this.payments.map(row => row.transferTransactionId), ...this.events.flatMap(row => row.transferId ?? [])].filter(id => ids.has(id)),
          };
        },
      },
    };
    try { return await work(tx); } catch (error) {
      this.assets = snapshot.assets; this.events = snapshot.events; this.reserve = snapshot.reserve;
      this.positions = snapshot.positions;
      this.institutions = snapshot.institutions; this.accounts = snapshot.accounts; this.categories = snapshot.categories; this.transactions = snapshot.transactions; this.entries = snapshot.entries; this.allocations = snapshot.allocations; this.forecasts = snapshot.forecasts; this.revisions = snapshot.revisions; this.settings = snapshot.settings; this.statements = snapshot.statements; this.items = snapshot.items; this.plans = snapshot.plans; this.payments = snapshot.payments; this.idempotency = snapshot.idempotency;
      throw error;
    }
  }
}
