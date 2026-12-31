import { DomainError } from "./domain-error.ts";
export { DomainError } from "./domain-error.ts";
export * from "./spaces.ts";
import { applyLot, initialBook, projectLots } from "./investment-lots.ts";

import { assetInputSchema, lotCommandSchema, type InvestmentAsset, type LotCommand, type LotEvent } from "@finance/contracts";
export type { InvestmentAsset, LotEvent } from "@finance/contracts";
import { allocateOpeningDebtSchema, correctOpeningBalanceSchema, financialCycleAt, investmentCategorySchema, investmentPositionInputSchema, openingInvestmentsSchema, reclassifyPositionSchema, type ReclassifyPosition, reserveSettingsSchema, type ReserveSettings } from "@finance/contracts";
import type {
  AccountType, InvestmentFlow, InvestmentPosition, InvestmentPositionInput, Portfolio, InvestmentScope, InvestmentSummary, CreateAccountInput,
  CreateStatementAdjustmentInput, CreateCashbackInput, CreateCreditPurchaseInput, CreateExpenseInput, CreateIncomeInput, CreateRefundInput,
  AllocateOpeningDebtInput, CreateStatementInput, CreateTransferInput, DomainErrorCode, PayStatementInput,
  PreviewTransactionInput, PreviewTransactionOutput, CreateExpenseForecastInput, CategoryReport, DailySpending, ReportTrend, SpendingReport,
  RealizeExpenseForecastInput, CorrectTransactionInput, ReverseTransactionInput, TransactionAuditContext,
} from "@finance/contracts";

export type UUID = string;
export type Minor = bigint;
export type Account = { id: UUID; name: string; type: AccountType; currency: string; openingBalanceMinor: Minor; openingDate: string; openingInvestments?: CreateAccountInput["openingInvestments"] | null; institutionId: UUID | null; isArchived: boolean };
export type Institution = { id: UUID; name: string; isArchived: boolean };
export type Category = { id: UUID; name: string; type: "income" | "expense"; parentId: UUID | null; isArchived: boolean };
export type CardSettings = { reportingAccountId?: UUID | null; creditLimitMinor: Minor | null; closingDay: number; dueDay: number; billingTimezone: string; billingMode: "manual" | "automatic" };
export type CreateAccountCommand = Omit<Account, "id" | "isArchived"> & { id?: UUID; openingReserveByCategory?: CreateAccountInput["openingReserveByCategory"]; cardSettings?: CardSettings };
export type Transaction = { id: UUID; kind: string; occurredOn: string; postedOn: string | null; description: string; counterpartyName: string | null; notes: string | null; reviewStatus: "confirmed" | "needs_review"; paymentMethod: string | null; relatedTransactionId: UUID | null; idempotencyKey: string | null; source: string };
export type ExpenseForecast = CreateExpenseForecastInput & { id: UUID; currency: string; status: "projected" | "realized" | "cancelled"; realizedTransactionId: UUID | null; createdAt: string };
export type TransactionRevision = { id: UUID; transactionId: UUID; revisionNumber: number; reason: string; actor: string; source: string; metadata: Partial<Pick<Transaction, "description" | "counterpartyName" | "notes" | "reviewStatus">>; allocations: Array<{ categoryId: UUID | null; amountMinor: Minor }> | null; createdAt: string };
export type Entry = { id: UUID; transactionId: UUID; accountId: UUID; amountMinor: Minor };
export type Allocation = { id: UUID; transactionId: UUID; categoryId: UUID | null; amountMinor: Minor };
export type Statement = { id: UUID; cardAccountId: UUID; cycleStartOn: string; closingOn: string; dueOn: string; openingDebtMinor?: Minor | null; status: "open" | "closed" | "paid" | "partially_paid" | "overdue" };
type RefundStatementTarget = { statement: Statement; plan: null } | { statement: null; plan: { cycleStartOn: string; closingOn: string; dueOn: string } };
export type StatementItem = { id: UUID; statementId: UUID; sourceTransactionId: UUID; installmentPlanId: UUID | null; installmentNumber: number | null; itemType: string; amountMinor: Minor; description: string };
export type InstallmentPlan = { id: UUID; purchaseTransactionId: UUID; totalAmountMinor: Minor; installmentCount: number };
export type StatementPayment = { id: UUID; statementId: UUID; transferTransactionId: UUID; amountMinor: Minor };
export type Persisted<T> = { value: T; replayed: boolean };
export type Idempotency = { key: string; payload: unknown };

export type StoredInvestmentPosition = InvestmentPositionInput & {
  id: UUID;
  source: "manual" | "hermes";
  recordedAt: string;
};

/**
 * Facts of the requested period, plus every account movement from its opening up to the end of the period. Movements
 * before the period may arrive condensed per account, except in investment accounts, whose statements need the exact dates.
 */
export type ReportingData = {
  transactions: Array<Pick<Transaction, "id" | "kind" | "occurredOn" | "paymentMethod"> & { isReversed: boolean }>;
  entries: Array<Omit<Entry, "id">>; allocations: Array<Omit<Allocation, "id">>;
  /** Only corrections that replaced the allocations. */
  revisions: Array<Pick<TransactionRevision, "transactionId" | "revisionNumber" | "allocations">>;
  movements: Array<{ accountId: UUID; occurredOn: string; amountMinor: Minor }>;
  accounts: Account[]; categories: Category[];
};
export type HistorySelection = { ids: UUID[] } | { from: string; to: string; accountId?: UUID; /** Newest transactions that are not part of a cancellation. */ latest?: number };
export type HistoryData = {
  /** Newest first. */
  transactions: Transaction[]; entries: Entry[]; allocations: Allocation[]; revisions: TransactionRevision[];
  /** Reversals and refunds of the selected transactions, whatever their date. */
  related: Array<Pick<Transaction, "id" | "kind" | "relatedTransactionId">>;
  /** Selected transfers that pay a statement or fund an investment purchase. */
  committedIds: UUID[];
};
export type StatementTotals = Statement & { itemCount: number; itemsMinor: Minor; paymentCount: number; paidMinor: Minor };

export interface TransactionContext {
  readonly investments: {
    assets(): Promise<InvestmentAsset[]>;
    addAsset(asset: InvestmentAsset, source: LotEvent["source"]): Promise<void>;
    events(accountId?: UUID, through?: string): Promise<LotEvent[]>;
    append(event: LotEvent): Promise<void>;
  };
  readonly reserveSettings: {
    get(): Promise<ReserveSettings>;
    insert(settings: ReserveSettings, id: UUID, source: StoredInvestmentPosition["source"]): Promise<void>;
  };
  readonly investmentPositions: {
    list(accountId: UUID): Promise<StoredInvestmentPosition[]>;
    latest(to: string): Promise<Pick<StoredInvestmentPosition, "id" | "accountId" | "referenceOn" | "usesOpeningCash" | "cashMinor" | "byCategory" | "purpose">[]>;
    insert(position: StoredInvestmentPosition): Promise<void>;
  };
  readonly reporting: { load(period: { from: string; to: string }): Promise<ReportingData> };
  readonly history: { load(selection: HistorySelection): Promise<HistoryData> };
  readonly institutions: { get(id: UUID): Promise<Institution | null>; save(value: Institution): Promise<void>; list(): Promise<Institution[]> };
  readonly accounts: { correctOpeningBalance(id: UUID, amount: Minor): Promise<void>; get(id: UUID): Promise<Account | null>; save(value: Account): Promise<void>; balance(id: UUID, through?: string): Promise<Minor>; /** Sum of movements by account. Accounts without movements are absent. */ balances(through?: string): Promise<Map<UUID, Minor>>; list(): Promise<Account[]> };
  readonly categories: { get(id: UUID): Promise<Category | null>; save(value: Category & { name: string; parentId: UUID | null }): Promise<void>; list(): Promise<Category[]> };
  readonly transactions: { save(value: Transaction): Promise<void>; findByIdempotency(key: string): Promise<{ transaction: Transaction; payload: unknown } | null>; get(id: UUID): Promise<Transaction | null>; list(from: string, to: string): Promise<Transaction[]>; /** Reversals and refunds of a transaction. */ listRelated(id: UUID): Promise<Transaction[]> };
  readonly entries: { add(value: Omit<Entry, "id">): Promise<Entry>; listByAccount(id: UUID, through?: string): Promise<Entry[]>; listByTransaction(id: UUID): Promise<Entry[]> };
  readonly allocations: { addMany(values: Array<Omit<Allocation, "id">>): Promise<Allocation[]>; listByTransaction(id: UUID): Promise<Allocation[]> };
  readonly forecasts: { save(value: ExpenseForecast): Promise<void>; get(id: UUID, lock?: boolean): Promise<ExpenseForecast | null>; list(from: string, to: string, currency?: string): Promise<ExpenseForecast[]> };
  readonly revisions: { add(value: TransactionRevision): Promise<void>; listByTransaction(id: UUID): Promise<TransactionRevision[]> };
  readonly cards: {
    getSettings(accountId: UUID): Promise<(CardSettings & { accountId: UUID }) | null>;
    listSettings(): Promise<Array<CardSettings & { accountId: UUID }>>;
    listReportingCards(accountId: UUID): Promise<UUID[]>;
    saveSettings(value: CardSettings & { accountId: UUID }): Promise<void>;
  };
  readonly statements: {
    get(id: UUID): Promise<Statement | null>; findByClosingDate(cardAccountId: UUID, closingOn: string): Promise<Statement | null>;
    list(cardAccountId: UUID, from?: string, to?: string): Promise<Statement[]>; save(value: Statement): Promise<void>;
    /** Cards whose opening debt already belongs to a statement. */
    openingDebtCards(): Promise<UUID[]>;
    totals(): Promise<StatementTotals[]>;
    details(ids: UUID[]): Promise<{ items: StatementItem[]; payments: StatementPayment[] }>;
    setOpeningDebt(id: UUID, amount: Minor | null, status?: "open" | "closed"): Promise<void>;
    addItems(values: Array<Omit<StatementItem, "id">>): Promise<StatementItem[]>; items(id: UUID): Promise<StatementItem[]>;
  };
  readonly installmentPlans: { save(value: InstallmentPlan): Promise<void>; getByPurchase(id: UUID): Promise<InstallmentPlan | null> };
  readonly payments: { save(value: StatementPayment): Promise<void>; list(statementId: UUID): Promise<StatementPayment[]>; findByTransfer(id: UUID): Promise<StatementPayment[]> };
  readonly idempotency: { claim(key: string, payload: unknown): Promise<{ replayed: boolean; result: unknown | null }> ; complete(key: string, result: unknown): Promise<void> };
}

export interface FinanceRepository {
  /** Must provide serializable/row-locked atomic writes, unique idempotency claims, and conflict on payload mismatch. */
  transaction<T>(work: (tx: TransactionContext) => Promise<T>, options?: { /** One consistent snapshot, without write locks. */ readOnly?: boolean }): Promise<T>;
}

const fail = (code: DomainErrorCode, message: string, details?: Record<string, unknown>): never => { throw new DomainError(code, message, details); };
const civilDateFormats = new Map<string, Intl.DateTimeFormat>();
/** Building a formatter costs far more than using it, and a list of statements needs one per item. */
function civilDateFormat(timeZone: string) {
  const known = civilDateFormats.get(timeZone);
  if (known) return known;
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  civilDateFormats.set(timeZone, format);
  return format;
}
const todayInBrazil = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(new Date());
const isBank = (type: AccountType | undefined) => type === "checking" || type === "savings";

function investmentTransfer<T extends { amountMinor: bigint }>(kind: string, entries: T[], accountType: (entry: T) => AccountType | undefined) {
  if (kind !== "transfer" || entries.length !== 2) return;
  const [first, second] = entries;
  const broker = accountType(first) === "investment" ? first : second;
  const other = broker === first ? second : first;
  if (accountType(broker) !== "investment" || !isBank(accountType(other))) return;
  const flow: InvestmentFlow = broker.amountMinor > 0n ? "contribution" : "cash_return";
  return { broker, flow };
}

const asMinor = (value: string): bigint => BigInt(value);
const id = (): UUID => globalThis.crypto.randomUUID();
function isIanaTimeZone(value: string): boolean { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }

export function splitInstallments(total: Minor, count: number): Minor[] {
  if (total <= 0n || !Number.isInteger(count) || count < 1 || count > 120 || total < BigInt(count)) fail("VALIDATION_ERROR", "Total e número de parcelas inválidos");
  const base = total / BigInt(count);
  const remainder = total % BigInt(count);
  return Array.from({ length: count }, (_, index) => base + (index === count - 1 ? remainder : 0n));
}

export function addMonths(date: string, months: number, day: number): string {
  const [year, month] = date.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, lastDay);
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

function reportPeriods(from: string, to: string, startDay = 1): { from: string; to: string }[] {
  const periods = [];
  let start = from;
  while (start <= to) {
    const { to: end } = financialCycleAt(start, startDay);
    periods.push({ from: start, to: end > to ? to : end });
    if (end >= to) break;
    const next = new Date(`${end}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    start = next.toISOString().slice(0, 10);
  }
  return periods;
}

function dueDate(closingOn: string, closingDay: number, dueDay: number): string {
  const dueInClosingMonth = addMonths(closingOn, 0, dueDay);
  return dueDay <= closingDay ? addMonths(dueInClosingMonth, 1, dueDay) : dueInClosingMonth;
}

function statementBilled(statement: Statement, items: StatementItem[]): Minor {
  return items.reduce((sum, item) => sum + item.amountMinor, statement.openingDebtMinor ?? 0n);
}

function splitByCurrency<T extends { currency: string }>(rows: T[]): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const row of rows) result.set(row.currency, [...(result.get(row.currency) ?? []), row]);
  return result;
}

function openingPosition(account: CreateAccountCommand, accountId: UUID, reserveByCategory: NonNullable<CreateAccountCommand["openingReserveByCategory"]>): InvestmentPositionInput {
  if (!account.openingInvestments || account.openingDate > todayInBrazil() || !openingInvestmentsSchema.safeParse(reserveByCategory).success)
    return fail("VALIDATION_ERROR", "Confira os valores aplicados e a data da abertura da reserva.");
  const byCategory = { ...account.openingInvestments };
  for (const category of investmentCategorySchema.options) {
    const reserved = reserveByCategory[category];
    if (!reserved) continue;
    const rest = BigInt(byCategory[category] ?? 0) - BigInt(reserved);
    if (rest < 0n) fail("VALIDATION_ERROR", "A reserva não pode exceder o total aplicado na classe.");
    byCategory[category] = rest.toString();
  }
  return investmentPositionInputSchema.parse({ accountId, referenceOn: account.openingDate, usesOpeningCash: true, cashMinor: account.openingBalanceMinor.toString(),
    byCategory, purpose: { reserveByCategory } });
}

function completePosition(account: Account, position: Pick<InvestmentPositionInput, "referenceOn" | "byCategory" | "purpose">) {
  return investmentCategorySchema.options.every(category => position.byCategory[category] !== undefined)
    || preservesOpening(account, position);
}

function preservesOpening(account: Account, position: Pick<InvestmentPositionInput, "referenceOn" | "byCategory" | "purpose">) {
  const opening = account.openingInvestments;
  return !!opening && position.referenceOn === account.openingDate && investmentCategorySchema.options.every(category =>
    BigInt(position.byCategory[category] ?? 0) + BigInt(position.purpose?.reserveByCategory[category] ?? 0) === BigInt(opening[category] ?? 0));
}

function emptyPortfolio(): Portfolio {
  const empty = () => ({ byCategory: {}, amountMinor: "0", gainMinor: "0" });
  return { strategic: empty(), reserve: empty(), liquidity: [], incomplete: false };
}

function portfolioFor({ accountId, byCategory, purpose }: Pick<InvestmentPositionInput, "accountId" | "byCategory" | "purpose">): Portfolio {
  const portfolio = emptyPortfolio();
  let strategic = 0n, reserve = 0n;
  for (const category of investmentCategorySchema.options) {
    const reserved = BigInt(purpose?.reserveByCategory[category] ?? 0);
    const invested = BigInt(byCategory[category] ?? 0);
    if (invested) portfolio.strategic.byCategory[category] = invested.toString();
    if (reserved) {
      portfolio.reserve.byCategory[category] = reserved.toString();
      portfolio.liquidity.push({ accountId, category, amountMinor: reserved.toString(), terms: purpose?.liquidity?.[category] ?? null });
    }
    strategic += invested;
    reserve += reserved;
  }
  portfolio.strategic.amountMinor = strategic.toString();
  portfolio.reserve.amountMinor = reserve.toString();
  portfolio.strategic.gainMinor = purpose?.strategicNetPrincipalMinor !== undefined
    ? (strategic - BigInt(purpose.strategicNetPrincipalMinor)).toString() : purpose?.strategicGainMinor ?? (strategic ? null : "0");
  portfolio.reserve.gainMinor = purpose?.reserveNetPrincipalMinor !== undefined
    ? (reserve - BigInt(purpose.reserveNetPrincipalMinor)).toString() : purpose?.reserveGainMinor ?? (reserve ? null : "0");
  return portfolio;
}

function mergePortfolio(total: Portfolio, current: Portfolio) {
  total.incomplete ||= current.incomplete;
  if (current.immediateMinor !== undefined) total.immediateMinor = (BigInt(total.immediateMinor ?? 0) + BigInt(current.immediateMinor)).toString();
  total.liquidity.push(...current.liquidity);
  for (const key of ["strategic", "reserve"] as const) {
    const target = total[key], source = current[key];
    target.amountMinor = (BigInt(target.amountMinor) + BigInt(source.amountMinor)).toString();
    target.gainMinor = target.gainMinor === null || source.gainMinor === null ? null
      : (BigInt(target.gainMinor) + BigInt(source.gainMinor)).toString();
    for (const category of investmentCategorySchema.options) {
      const amount = source.byCategory[category];
      if (amount) target.byCategory[category] = (BigInt(target.byCategory[category] ?? 0) + BigInt(amount)).toString();
    }
  }
}

const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row); else groups.set(key(row), [row]);
  }
  return groups;
}

export type HistoryFilter = { accountId?: UUID; categoryId?: UUID; search?: string; limit?: number };
export type TransactionHistory = Array<Omit<Transaction, "idempotencyKey"> & {
  entries: Array<Entry & { accountName: string; accountType: Account["type"]; currency: string }>;
  allocations: Array<{ id?: UUID; categoryId: UUID | null; amountMinor: Minor; categoryName: string | null; categoryType: Category["type"] | null }>;
  revisions: Array<Pick<TransactionRevision, "id" | "revisionNumber" | "reason" | "actor" | "source" | "createdAt">>;
  investmentFlow?: InvestmentFlow;
  reversalOfTransactionId: UUID | null; reversedByTransactionIds: UUID[]; canReverse: boolean;
}>;
type Period = { from: string; to: string };
type EconomicProjection = Array<{ date: string; currency: "BRL"; categoryId: UUID | null; income: bigint; expense: bigint; entries: ReportingData["entries"]; kind: string; paymentMethod: string | null }>;
export type ReportDetails = { trends: ReportTrend[]; days: DailySpending[]; previous: { categories: CategoryReport[]; days: DailySpending[] } | null };
type StatementSelection = Period & { includePending?: boolean; includeOpeningDebtTargets?: boolean };

/** The reserve covers essential spending of the six complete months before the reference date. */
function essentialPeriod(to: string) {
  const today = todayInBrazil(), months = 6n;
  const asOf = to < today ? to : today;
  const expensesBefore = addMonths(asOf, 0, 1);
  return { asOf, months, expensesBefore, expensesFrom: addMonths(expensesBefore, -Number(months), 1) };
}

/** First date a summary of the period needs. */
function summaryWindow(from: string, to: string) {
  const { expensesFrom } = essentialPeriod(to);
  return from < expensesFrom ? from : expensesFrom;
}

export class FinanceService {
  constructor(private readonly repository: FinanceRepository) {}

  private read<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> { return this.repository.transaction(work, { readOnly: true }); }

  private async idempotent<T>(operation: string, key: string, payload: unknown, work: (tx: TransactionContext) => Promise<T>): Promise<Persisted<T>> {
    return this.repository.transaction(async tx => {
      const fingerprint = JSON.parse(JSON.stringify({ operation, payload }, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value));
      const claim = await tx.idempotency.claim(key, fingerprint);
      if (claim.replayed && claim.result !== null) return { value: claim.result as T, replayed: true };
      const result = await work(tx);
      await tx.idempotency.complete(key, result);
      return { value: result, replayed: false };
    });
  }

  investmentAssets() {
    return this.read(tx => tx.investments.assets());
  }

  async createInvestmentAsset(raw: Omit<InvestmentAsset, "id">, key: string, source: LotEvent["source"]) {
    const parsed = assetInputSchema.safeParse(raw);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Confira os dados do ativo.");
    const input = parsed.data;
    return (await this.idempotent("createInvestmentAsset", key, { input, source }, async tx => {
      if (["CDB", "LCI", "LCA", "TESOURO", "DEBÊNTURE"].includes(input.type.toUpperCase()) && input.category !== "fixed_income")
        fail("VALIDATION_ERROR", "O tipo informado exige a classe renda fixa.");
      if (input.category === "fixed_income" && !input.issuerId) fail("VALIDATION_ERROR", "Selecione o emissor do título.");
      if (input.issuerId) {
        const issuer = await tx.institutions.get(input.issuerId);
        if (!issuer || issuer.isArchived) fail("NOT_FOUND", "Emissor não encontrado.");
      }
      const asset = { ...input, id: id() };
      await tx.investments.addAsset(asset, source);
      return asset.id;
    })).value;
  }

  private async readLots(tx: TransactionContext, accountId: UUID, through: string) {
    const account = await this.requireAccount(tx, accountId);
    if (account.type !== "investment") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta de investimento.");
    const events = await tx.investments.events(accountId);
    const assets = await tx.investments.assets();
    const positions = await tx.investmentPositions.list(accountId);
    const base = positions.filter(row => row.referenceOn <= (events[0]?.on ?? through))
      .sort((a, b) => b.referenceOn.localeCompare(a.referenceOn))[0];
    const portfolio = portfolioFor(base ?? { accountId, byCategory: account.openingInvestments ?? {} });
    const cash = account.openingBalanceMinor + await tx.accounts.balance(accountId, through);
    const book = initialBook(portfolio, cash.toString());
    if (!events.length && base) {
      book.basePositionId = base.id;
      if (!base.usesOpeningCash) {
        const debit = account.openingBalanceMinor + await tx.accounts.balance(accountId, base.referenceOn) - BigInt(base.cashMinor);
        if (debit) book.reconciliation = { on: base.referenceOn, debitMinor: debit.toString() };
      }
    }
    projectLots(book, assets, events, through, portfolio);
    const data = await tx.reporting.load({ from: "0001-01-01", to: through });
    const accounts = new Map(data.accounts.map(row => [row.id, row.type]));
    const transfers = new Map(data.transactions.filter(row => row.kind === "transfer" && !row.isReversed).map(row => [row.id, row]));
    const incoming = new Set(data.entries.filter(row => row.amountMinor < 0n && isBank(accounts.get(row.accountId))).map(row => row.transactionId));
    const used = new Map<UUID, bigint>();
    for (const event of events) if (event.transferId) {
      used.set(event.transferId, (used.get(event.transferId) ?? 0n) - BigInt(event.effect.cashMinor));
    }
    for (const entry of data.entries) {
      if (entry.accountId !== accountId || entry.amountMinor <= 0n || !incoming.has(entry.transactionId)) continue;
      const transfer = transfers.get(entry.transactionId);
      if (!transfer) continue;
      const available = entry.amountMinor - (used.get(transfer.id) ?? 0n);
      if (available > 0n) book.transfers.push({ id: transfer.id, on: transfer.occurredOn, availableMinor: available.toString() });
    }
    return { book, assets, base, account, positions };
  }

  investmentLots(accountId: UUID) {
    return this.read(async tx => (await this.readLots(tx, accountId, todayInBrazil())).book);
  }

  private async prepareLot(tx: TransactionContext, raw: LotCommand) {
    const parsed = lotCommandSchema.safeParse(raw);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Confira a operação de investimento.");
    const input = parsed.data;
    const { accountId, on, action } = input;
    if (on > todayInBrazil()) fail("VALIDATION_ERROR", "Registre somente operações liquidadas até hoje.");
    const { book, assets, base, account, positions } = await this.readLots(tx, accountId, on);
    if (action.kind === "valuation" && action.observedAt && (Date.parse(action.observedAt) > Date.now() ||
      action.observedAt.slice(0, 10) !== on)) fail("VALIDATION_ERROR", "Confira a data e a hora da avaliação.");
    this.assertAfterOpening(account, on);
    if (!book.version) {
      if (positions.some(row => row.referenceOn > on)) fail("CONFLICT", "Inicie os lotes a partir do último extrato.");
      if (base && !completePosition(account, base)) fail("CONFLICT", "Antes do corte, complete as classes do extrato.");
    }
    if ((action.kind === "buy" || action.kind === "opening") && action.basePositionId !== book.basePositionId)
      fail("CONFLICT", "O extrato de abertura mudou. Atualize os lotes e simule novamente.");
    const debit = action.kind === "opening" ? action.reconcileDebitMinor : undefined;
    if (book.reconciliation && BigInt(book.reconciliation.debitMinor) < 0n)
      fail("CONFLICT", "Caixa contábil abaixo do extrato. Confira os lançamentos antes do corte.");
    if (book.reconciliation?.debitMinor !== debit)
      fail("CONFLICT", "Confira o caixa do extrato. Para conciliar valores já aplicados, confirme a diferença em Detalhar saldo anterior.");
    if (action.kind === "buy" && action.bankId) {
      const bank = await this.requireAccount(tx, action.bankId);
      if (!isBank(bank.type)) fail("INVALID_ACCOUNT_TYPE", "A origem da transferência deve ser conta corrente ou poupança.");
      this.assertAfterOpening(bank, on);
    }
    const eventId = id();
    const effect = applyLot(book, assets, input, eventId);
    if (action.kind === "buy" && action.transferId && !book.transfers.some(row =>
      row.id === action.transferId && BigInt(row.availableMinor) >= -BigInt(effect.cashMinor))) {
      fail("CONFLICT", "Transferência indisponível ou já utilizada.");
    }
    return { input, effect, eventId };
  }

  previewLot(input: LotCommand) {
    return this.read(async tx => (await this.prepareLot(tx, input)).effect);
  }

  async recordLot(raw: LotCommand, key: string, source: LotEvent["source"]) {
    return (await this.idempotent("recordLot", key, { raw, source }, async tx => {
      const { input, effect, eventId } = await this.prepareLot(tx, raw);
      const { accountId, on: occurredOn, action } = input;
      let transferId = action.kind === "buy" ? action.transferId ?? null : null;
      if (action.kind === "buy" && action.bankId) {
        const transfer = await this.persistTransfer(tx, { occurredOn, source, description: "Transferência para compra",
          fromAccountId: action.bankId, toAccountId: accountId, amountMinor: effect.contributionMinor, reviewStatus: "confirmed" }, key);
        transferId = transfer.id;
      }
      let transactionId = null;
      if (effect.cashMinor !== "0") {
        const description = action.kind === "opening" ? "Conciliação de caixa na abertura de lotes" : action.kind === "buy" ? "Compra de ativo" : action.kind === "payment" ? "Pagamento do ativo" : "Saída de investimento";
        const transaction = this.transactionFrom({ occurredOn, source, description }, "investment", transferId, transferId ? null : key, null);
        await tx.transactions.save(transaction);
        await tx.entries.add({ transactionId: transaction.id, accountId, amountMinor: BigInt(effect.cashMinor) });
        transactionId = transaction.id;
      }
      await tx.investments.append({ ...input, id: eventId, effect, transactionId, transferId, source, recordedAt: new Date().toISOString() });
      return eventId;
    })).value;
  }

  async configureReserve(raw: ReserveSettings, key: string, source: StoredInvestmentPosition["source"]): Promise<UUID> {
    const parsed = reserveSettingsSchema.safeParse(raw);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Confira a meta e as categorias essenciais.");
    const input = parsed.data;
    return (await this.idempotent("configureReserve", key, { input, source }, async tx => {
      if ((await tx.reserveSettings.get()).version !== input.version) fail("CONFLICT", "Consulte a configuração atual da reserva.");
      const categories = new Set((await tx.categories.list()).filter(row => row.type === "expense" && !row.isArchived).map(row => row.id));
      if (input.essentialCategoryIds.some(category => !categories.has(category))) fail("VALIDATION_ERROR", "Selecione categorias de despesa ativas.");
      const version = id();
      await tx.reserveSettings.insert(input, version, source);
      return version;
    })).value;
  }

  async recordInvestmentPosition(raw: InvestmentPositionInput, key: string, source: StoredInvestmentPosition["source"]): Promise<UUID> {
    const parsed = investmentPositionInputSchema.safeParse(raw);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Confira os valores e a data da posição.");
    const input = parsed.data;
    const purpose = input.purpose;
    for (const category of investmentCategorySchema.options) {
      const reserved = input.purpose?.reserveByCategory[category];
      if (!reserved && input.purpose?.liquidity?.[category]) {
        fail("VALIDATION_ERROR", "Informe liquidez apenas para valores reservados.");
      }
    }
    return (await this.idempotent("recordInvestmentPosition", key, { input, source }, async tx => {
      const account = await this.requireAccount(tx, input.accountId);
      if (account.type !== "investment") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta de investimento.");
      if ((purpose?.strategicNetPrincipalMinor !== undefined || purpose?.reserveNetPrincipalMinor !== undefined)
        && (purpose.strategicGainMinor !== undefined || purpose.reserveGainMinor !== undefined || !completePosition(account, input))) {
        fail("VALIDATION_ERROR", "Para calcular o rendimento, preencha todas as classes e informe somente o principal líquido.");
      }
      if (input.referenceOn < account.openingDate) fail("VALIDATION_ERROR", "A data da posição deve ser igual ou posterior à abertura da conta.");
      const today = todayInBrazil();
      if (input.referenceOn > today) fail("VALIDATION_ERROR", "Use uma data de referência até hoje.");
      const [cutover] = await tx.investments.events(account.id);
      if (cutover && input.referenceOn <= cutover.on) fail("CONFLICT", "A base de abertura dos lotes está fechada para alterações.");
      const history = await tx.investmentPositions.list(account.id);
      const current = history.find(row => row.referenceOn === input.referenceOn);
      if (current?.id !== input.replacesId) fail("CONFLICT", "Já existe uma posição nessa data ou a posição foi alterada. Consulte o histórico antes de corrigir.");
      if (current?.usesOpeningCash && input.usesOpeningCash === undefined)
        fail("CONFLICT", "Confirme se a correção mantém o caixa inicial ou registra um extrato.");
      if (input.usesOpeningCash && ((current && !current.usesOpeningCash) || !preservesOpening(account, input)
        || BigInt(input.cashMinor) !== account.openingBalanceMinor))
        fail("CONFLICT", "Confira o caixa inicial e os totais de abertura de cada classe.");
      if (!input.purpose && (current ?? history
        .filter(row => row.referenceOn < input.referenceOn).sort((a, b) => b.referenceOn.localeCompare(a.referenceOn))[0])?.purpose) {
        fail("VALIDATION_ERROR", "Confirme a finalidade da posição. Use reserveByCategory vazio para zerar a reserva.");
      }
      const positionId = id();
      await tx.investmentPositions.insert({ ...input, id: positionId, source, recordedAt: new Date().toISOString() });
      return positionId;
    })).value;
  }

  async reclassifyInvestmentPosition(raw: ReclassifyPosition, key: string, source: StoredInvestmentPosition["source"]): Promise<UUID> {
    const parsed = reclassifyPositionSchema.safeParse(raw);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Confira a classe, o valor e as finalidades.");
    const input = parsed.data;
    return (await this.idempotent("reclassifyInvestmentPosition", key, { input, source }, async tx => {
      const { accountId, referenceOn, category, expectedPositionId } = input;
      const account = await this.requireAccount(tx, accountId);
      if (account.type !== "investment") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta de investimento.");
      if ((await tx.investments.events(accountId)).length)
        fail("CONFLICT", "Esta conta já possui lotes. Reclassifique o lote em Ativos e compras.");
      const [latest] = (await tx.investmentPositions.list(accountId)).sort((a, b) => b.referenceOn.localeCompare(a.referenceOn));
      if ((latest?.id ?? null) !== expectedPositionId || referenceOn !== (latest?.referenceOn ?? account.openingDate)
        || (!latest && !account.openingInvestments) || referenceOn > todayInBrazil())
        fail("CONFLICT", "Consulte a posição mais recente e confirme a data e a versão.");
      const purpose = latest?.purpose;
      if (purpose?.reserveNetPrincipalMinor !== undefined || purpose?.strategicNetPrincipalMinor !== undefined)
        fail("CONFLICT", "Use Corrigir posição para confirmar o principal líquido de cada finalidade.");
      if (latest && input.toPurpose === "strategic" && latest.byCategory[category] === undefined && !completePosition(account, latest))
        fail("CONFLICT", "Confirme o saldo de longo prazo desta classe em Corrigir posição antes de devolver valores.");
      const byCategory = { ...(latest?.byCategory ?? account.openingInvestments) };
      const reserveByCategory = { ...purpose?.reserveByCategory };
      const liquidity = { ...purpose?.liquidity };
      const delta = BigInt(input.amountMinor) * (input.toPurpose === "reserve" ? 1n : -1n);
      const strategic = BigInt(byCategory[category] ?? 0) - delta;
      const priorReserve = BigInt(reserveByCategory[category] ?? 0);
      const reserve = priorReserve + delta;
      if (strategic < 0n || reserve < 0n) fail("VALIDATION_ERROR", "Valor superior ao saldo de origem nesta classe.");
      byCategory[category] = strategic.toString();
      if (reserve === 0n) {
        delete reserveByCategory[category];
        delete liquidity[category];
      } else {
        reserveByCategory[category] = reserve.toString();
        if (input.liquidity) {
          if (priorReserve > 0n && liquidity[category] !== input.liquidity)
            fail("CONFLICT", "Confirme a liquidez do saldo total da classe em Corrigir posição.");
          liquidity[category] = input.liquidity;
        }
      }
      const next = investmentPositionInputSchema.safeParse({
        accountId, referenceOn, byCategory, usesOpeningCash: !latest || !!latest.usesOpeningCash,
        cashMinor: latest && !latest.usesOpeningCash ? latest.cashMinor : account.openingBalanceMinor.toString(),
        ...(latest && { replacesId: latest.id }), purpose: { ...purpose, reserveByCategory, liquidity },
      });
      if (!next.success) return fail("VALIDATION_ERROR", "A posição resultante excede o limite permitido.");
      const positionId = id();
      await tx.investmentPositions.insert({ ...next.data, id: positionId, source, recordedAt: new Date().toISOString() });
      return positionId;
    })).value;
  }

  async investmentPositionHistory(accountId: UUID): Promise<InvestmentPosition[]> {
    return this.read(async tx => {
      const account = await tx.accounts.get(accountId);
      if (!account) return fail("NOT_FOUND", "Conta não encontrada.");
      if (account.type !== "investment") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta de investimento.");
      const stored = await tx.investmentPositions.list(accountId);
      const [cutover] = await tx.investments.events(accountId);
      const rows: Array<Omit<InvestmentPosition, "totalMinor" | "knownTotalMinor" | "sharesInTenthsOfPercent" | "previousOn" | "changeByCategory">> = [...stored];
      if (account.openingInvestments && !stored.some(row => row.referenceOn === account.openingDate)) {
        rows.push({
          id: null, accountId, referenceOn: account.openingDate, usesOpeningCash: true, source: "opening", recordedAt: null,
          cashMinor: account.openingBalanceMinor.toString(), byCategory: account.openingInvestments,
        });
      }
      rows.sort((a, b) => a.referenceOn.localeCompare(b.referenceOn));
      return rows.map((row, index) => {
        const previous = rows[index - 1];
        const complete = completePosition(account, row);
        const portfolio = portfolioFor(row);
        const invested = BigInt(portfolio.strategic.amountMinor);
        const sharesInTenthsOfPercent: InvestmentPosition["sharesInTenthsOfPercent"] = {};
        const changeByCategory: InvestmentPosition["changeByCategory"] = {};
        for (const category of investmentCategorySchema.options) {
          const value = row.byCategory[category];
          if (value === undefined) continue;
          const amount = BigInt(value);
          if (invested > 0n) sharesInTenthsOfPercent[category] = Number((amount * 1000n + invested / 2n) / invested);
          const earlier = previous?.byCategory[category];
          if (earlier !== undefined) changeByCategory[category] = (amount - BigInt(earlier)).toString();
        }
        const cashMinor = row.usesOpeningCash ? account.openingBalanceMinor.toString() : row.cashMinor;
        const knownTotalMinor = (invested + BigInt(portfolio.reserve.amountMinor) + BigInt(cashMinor)).toString();
        return { ...row, cashMinor, ...(cutover && row.referenceOn <= cutover.on && { locked: true }), knownTotalMinor, totalMinor: complete ? knownTotalMinor : null,
          sharesInTenthsOfPercent, previousOn: previous?.referenceOn ?? null, changeByCategory };
      }).reverse();
    });
  }

  async createInstitution(input: { id?: UUID; name: string }, key: string): Promise<UUID> {
    return (await this.idempotent("createInstitution", key, input, async tx => { const institutionId = input.id ?? id(); if (await tx.institutions.get(institutionId)) fail("CONFLICT", "Instituição já existe"); await tx.institutions.save({ id: institutionId, name: input.name.trim(), isArchived: false }); return institutionId; })).value;
  }

  async createAccount(input: CreateAccountCommand, key: string, source: StoredInvestmentPosition["source"] = "manual"): Promise<UUID> {
    return (await this.idempotent("createAccount", key, input.openingReserveByCategory ? { input, source } : input, async tx => {
      if (input.currency !== "BRL") fail("CURRENCY_MISMATCH", "Somente BRL é suportado");
      if (input.type === "investment" && !input.institutionId) fail("VALIDATION_ERROR", "Selecione a instituição da conta de investimento.");
      if (input.openingInvestments != null && (input.type !== "investment" || !openingInvestmentsSchema.safeParse(input.openingInvestments).success)) {
        fail("VALIDATION_ERROR", "Informe valores de abertura positivos por categoria de investimento.");
      }
      if (input.cardSettings && !isIanaTimeZone(input.cardSettings.billingTimezone)) fail("VALIDATION_ERROR", "Fuso horário IANA inválido");
      if (input.institutionId && !await tx.institutions.get(input.institutionId)) fail("NOT_FOUND", "Instituição não encontrada");
      if (input.type === "credit_card" && !input.cardSettings) fail("VALIDATION_ERROR", "Configuração obrigatória para cartão");
      if (input.type !== "credit_card" && input.cardSettings) fail("INVALID_ACCOUNT_TYPE", "Configuração de cartão não se aplica a esta conta");
      await this.validateReportingAccount(tx, input.cardSettings?.reportingAccountId);
      const accountId = input.id ?? id();
      if (await tx.accounts.get(accountId)) fail("CONFLICT", "Conta já existe");
      const { cardSettings, openingReserveByCategory, ...accountInput } = input;
      const opening = openingReserveByCategory && openingPosition(accountInput, accountId, openingReserveByCategory);
      await tx.accounts.save({ ...accountInput, id: accountId, isArchived: false });
      if (opening) await tx.investmentPositions.insert({ ...opening, id: id(), source, recordedAt: new Date().toISOString() });
      if (cardSettings) {
        await tx.cards.saveSettings({ ...cardSettings, accountId });
        if (input.openingBalanceMinor < 0n) {
          const { closingOn, cycleStartOn } = this.purchaseStatements(input.openingDate, input.openingDate, cardSettings.closingDay);
          const statement = await this.ensureStatement(tx, accountId, closingOn, cycleStartOn, cardSettings.closingDay, cardSettings.dueDay, 0);
          await tx.statements.setOpeningDebt(statement.id, -input.openingBalanceMinor);
        }
      }
      return accountId;
    })).value;
  }

  async correctOpeningBalance(input: import("@finance/contracts").CorrectOpeningBalanceInput, key: string): Promise<UUID> {
    const parsed = correctOpeningBalanceSchema.safeParse(input);
    if (!parsed.success) fail("VALIDATION_ERROR", "Dados de correção do saldo inicial inválidos");
    input = parsed.data!;
    return (await this.idempotent("correctOpeningBalance", key, input, async tx => {
      const account = await this.requireAccount(tx, input.accountId);
      if (account.openingBalanceMinor !== BigInt(input.expectedOpeningBalanceMinor)) fail("CONFLICT", "O saldo inicial mudou. Atualize os dados e revise a correção.");
      await tx.accounts.correctOpeningBalance(account.id, BigInt(input.openingBalanceMinor));
      return { ...input, correctedAt: new Date().toISOString() };
    })).value.accountId;
  }

  async allocateOpeningDebt(input: AllocateOpeningDebtInput, key: string): Promise<UUID> {
    const parsed = allocateOpeningDebtSchema.safeParse(input);
    if (!parsed.success) return fail("VALIDATION_ERROR", "Informe o valor pendente e confirme a dívida de abertura.");
    const result = await this.idempotent("allocateOpeningDebt", key, parsed.data, async tx => {
      const card = await this.requireAccount(tx, parsed.data.cardAccountId);
      if (card.type !== "credit_card") return fail("INVALID_ACCOUNT_TYPE", "Selecione um cartão de crédito.");
      const amount = BigInt(parsed.data.amountMinor);
      const statements = await tx.statements.list(card.id);
      const source = statements.find(statement => statement.openingDebtMinor != null);
      let statement = statements.find(row => row.id === parsed.data.statementId);
      if (parsed.data.sourceStatementId) {
        const { reason } = parsed.data;
        if (!source || source.id !== parsed.data.sourceStatementId || source.status !== "open" || source.openingDebtMinor !== amount
          || !statement || statement.closingOn >= source.closingOn
          || (statement.status !== "open" && !(reason && statement.status === "closed"))) {
          return fail("CONFLICT", "Selecione a fatura de origem aberta e uma fatura anterior do mesmo cartão. Confirme o valor integral do vínculo.");
        }
        const [sourcePayments, targetPayments] = await Promise.all([
          tx.payments.list(source.id), tx.payments.list(statement.id),
        ]);
        if (sourcePayments.length || targetPayments.length) return fail("CONFLICT", "A correção exige faturas sem pagamentos registrados.");
        if (!reason && (statement.closingOn <= card.openingDate || (await tx.statements.items(source.id)).length
          || !(await tx.statements.items(statement.id)).length)) {
          return fail("CONFLICT", "Informe o motivo para corrigir o vínculo entre essas faturas.");
        }
        await tx.statements.setOpeningDebt(source.id, null);
        await tx.statements.setOpeningDebt(statement.id, amount, statement.status);
        return reason ? { ...parsed.data, statementId: statement.id, correctedAt: new Date().toISOString() } : statement.id;
      }
      if (amount > -card.openingBalanceMinor) return fail("VALIDATION_ERROR", "O valor supera a dívida registrada na abertura do cartão.");
      if (source) return fail("CONFLICT", "A dívida de abertura já foi vinculada a uma fatura.");
      if (!parsed.data.statementId) {
        const settings = await tx.cards.getSettings(card.id);
        if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada.");
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: settings.billingTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        this.assertAfterOpening(card, today);
        const openStatements = statements.filter(row => row.status === "open" && row.closingOn > card.openingDate && row.cycleStartOn <= today)
          .sort((first, second) => first.closingOn.localeCompare(second.closingOn));
        for (const open of openStatements) {
          if ((await tx.statements.items(open.id)).length) { statement = open; break; }
        }
        statement ??= statements.find(row => row.cycleStartOn <= today && today < row.closingOn);
        if (!statement) {
          const { closingOn, cycleStartOn } = this.purchaseStatements(today, today, settings.closingDay);
          statement = await this.ensureStatement(tx, card.id, closingOn, cycleStartOn, settings.closingDay, settings.dueDay, 0);
        }
      }
      if (!statement || statement.status !== "open" || statement.closingOn <= card.openingDate) return fail("CONFLICT", "Selecione uma fatura aberta do cartão posterior à abertura.");
      await tx.statements.setOpeningDebt(statement.id, amount);
      return statement.id;
    });
    return typeof result.value === "string" ? result.value : result.value.statementId;
  }

  async configureCard(input: CardSettings & { accountId: UUID }, key: string): Promise<void> {
    await this.idempotent("configureCard", key, input, async tx => {
      if (!isIanaTimeZone(input.billingTimezone)) fail("VALIDATION_ERROR", "Fuso horário IANA inválido");
      const account = await this.requireAccount(tx, input.accountId);
      if (account.type !== "credit_card") fail("INVALID_ACCOUNT_TYPE", "Configuração exige conta de cartão");
      if (input.closingDay < 1 || input.closingDay > 31 || input.dueDay < 1 || input.dueDay > 31 || input.creditLimitMinor !== null && input.creditLimitMinor < 0n) fail("VALIDATION_ERROR", "Configuração de cartão inválida");
      await this.validateReportingAccount(tx, input.reportingAccountId);
      await tx.cards.saveSettings(input);
      return true;
    });
  }

  private async validateReportingAccount(tx: TransactionContext, accountId: UUID | null | undefined) {
    if (!accountId) return;
    const account = await this.requireAccount(tx, accountId);
    if (account.type !== "checking" && account.type !== "savings") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta corrente ou poupança para vincular ao cartão");
  }

  async createCategory(input: { id?: UUID; name: string; type: "income" | "expense"; parentId: UUID | null }, key: string): Promise<UUID> {
    return (await this.idempotent("createCategory", key, input, async tx => {
      if (input.parentId && !await tx.categories.get(input.parentId)) fail("NOT_FOUND", "Categoria pai não encontrada");
      if (input.id && input.id === input.parentId) fail("VALIDATION_ERROR", "Categoria não pode ser pai de si mesma");
      const categoryId = input.id ?? id(); if (await tx.categories.get(categoryId)) fail("CONFLICT", "Categoria já existe"); await tx.categories.save({ ...input, id: categoryId, isArchived: false }); return categoryId;
    })).value;
  }

  async createIncome(input: CreateIncomeInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createIncome", key, input, tx => this.persistIncome(tx, input, key));
  }

  async createExpense(input: CreateExpenseInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createExpense", key, input, async tx => {
      return this.persistExpense(tx, input, key);
    });
  }

  async createExpenseForecast(input: CreateExpenseForecastInput, key: string): Promise<Persisted<ExpenseForecast>> {
    return this.idempotent("createExpenseForecast", key, input, async tx => {
      const account = await this.requireAccount(tx, input.accountId);
      this.ensureAllowedAccount(account, false); this.assertAfterOpening(account, input.expectedOn);
      await this.validateAllocations(tx, [{ categoryId: input.categoryId, amountMinor: -asMinor(input.amountMinor) }], "expense");
      const forecast: ExpenseForecast = { ...input, description: input.description.trim(), id: id(), currency: account.currency, status: "projected", realizedTransactionId: null, createdAt: new Date().toISOString() };
      await tx.forecasts.save(forecast); return forecast;
    });
  }

  async listExpenseForecasts(from: string, to: string, currency?: string, includePending = false): Promise<ExpenseForecast[]> {
    return this.read(tx => this.forecastsFor(tx, from, to, currency, includePending));
  }

  private async forecastsFor(tx: TransactionContext, from: string, to: string, currency?: string, includePending = false): Promise<ExpenseForecast[]> {
    if (!includePending) return tx.forecasts.list(from, to, currency);
    return (await tx.forecasts.list("0001-01-01", "9999-12-31", currency)).filter(row => row.status === "projected" || (row.expectedOn >= from && row.expectedOn <= to));
  }

  async realizeExpenseForecast(forecastId: UUID, input: RealizeExpenseForecastInput, key: string): Promise<Persisted<{ forecast: ExpenseForecast; transaction: Transaction }>> {
    return this.idempotent("realizeExpenseForecast", key, { forecastId, input }, async tx => {
      const forecast = await tx.forecasts.get(forecastId, true);
      if (!forecast) return fail("NOT_FOUND", "Previsão não encontrada");
      if (forecast.status !== "projected") return fail("CONFLICT", "Previsão não está projetada");
      const transaction = await this.persistExpense(tx, {
        occurredOn: input.occurredOn, postedOn: input.postedOn, description: forecast.description,
        accountId: forecast.accountId, amountMinor: forecast.amountMinor, paymentMethod: input.paymentMethod,
        source: input.source, reviewStatus: input.reviewStatus,
        counterpartyName: null, notes: null, allocations: [{ categoryId: forecast.categoryId, amountMinor: forecast.amountMinor }],
      }, key);
      const realized = { ...forecast, status: "realized" as const, realizedTransactionId: transaction.id };
      await tx.forecasts.save(realized); return { forecast: realized, transaction };
    });
  }

  async cancelExpenseForecast(forecastId: UUID, key: string): Promise<Persisted<ExpenseForecast>> {
    return this.idempotent("cancelExpenseForecast", key, { forecastId }, async tx => {
      const forecast = await tx.forecasts.get(forecastId, true);
      if (!forecast) return fail("NOT_FOUND", "Previsão não encontrada");
      if (forecast.status !== "projected") return fail("CONFLICT", "Somente previsão projetada pode ser cancelada");
      const cancelled = { ...forecast, status: "cancelled" as const }; await tx.forecasts.save(cancelled); return cancelled;
    });
  }

  async correctTransaction(input: CorrectTransactionInput, key: string, audit: TransactionAuditContext): Promise<Persisted<TransactionRevision>> {
    return this.idempotent("correctTransaction", key, { input, audit }, async tx => {
      if (Object.keys(input.metadata).length === 0 && input.allocations === undefined) return fail("VALIDATION_ERROR", "Informe ao menos um campo a corrigir");
      const transaction = await tx.transactions.get(input.transactionId);
      if (!transaction || !["income", "expense", "transfer"].includes(transaction.kind)) return fail("CONFLICT", "Tipo de transação não permite correção de metadados");
      const existingRefunds = (await tx.transactions.listRelated(transaction.id)).some(item => item.kind === "refund");
      if (input.allocations && existingRefunds) return fail("CONFLICT", "Não reclassifique categorias após reembolso; preserve os valores já conciliados");
      const priorRevisions = await tx.revisions.listByTransaction(transaction.id);
      const current = [...priorRevisions].reverse().find(revision => revision.allocations !== null)?.allocations ?? await tx.allocations.listByTransaction(transaction.id);
      if (input.allocations) {
        if (transaction.kind === "transfer") return fail("CONFLICT", "Transferência não possui classificação por categoria");
        const sign = transaction.kind === "income" ? 1n : -1n;
        const next = input.allocations.map(item => ({ categoryId: item.categoryId, amountMinor: sign * asMinor(item.amountMinor) }));
        this.assertAllocationSum(next, current.reduce((sum, allocation) => sum + allocation.amountMinor, 0n));
        await this.validateAllocations(tx, next, transaction.kind === "income" ? "income" : "expense");
      }
      const revision: TransactionRevision = {
        id: id(), transactionId: transaction.id, revisionNumber: priorRevisions.length + 1, reason: input.reason, actor: audit.actor, source: audit.source,
        metadata: input.metadata, allocations: input.allocations?.map(item => ({ categoryId: item.categoryId, amountMinor: (transaction.kind === "income" ? 1n : -1n) * asMinor(item.amountMinor) })) ?? null,
        createdAt: new Date().toISOString(),
      };
      await tx.revisions.add(revision); return revision;
    });
  }

  async reverseTransaction(input: ReverseTransactionInput, key: string, audit: TransactionAuditContext): Promise<Persisted<{ reversal: Transaction; replacement: Transaction | null }>> {
    return this.idempotent("reverseTransaction", key, { input, audit }, async tx => {
      const original = await tx.transactions.get(input.transactionId);
      if (!original || !["income", "expense", "transfer"].includes(original.kind)) return fail("CONFLICT", "Só é possível reverter receita, despesa avulsa ou transferência");
      if (original.kind === "expense" && original.paymentMethod === "credit") return fail("CONFLICT", "Compra no crédito exige correção via estorno vinculado; parcelas permanecem inalteradas");
      if ((await tx.payments.findByTransfer(original.id)).length) return fail("CONFLICT", "Pagamento de fatura não pode ser revertido por esta operação");
      const related = await tx.transactions.listRelated(original.id);
      if (original.kind === "transfer" && (await tx.investments.events()).some(row => row.transferId === original.id))
        fail("CONFLICT", "Transferência vinculada a uma compra.");
      const existingReverse = related.find(item => item.kind === "adjustment");
      if (existingReverse) return fail("CONFLICT", "Transação já possui reversão");
      const originalEntries = await tx.entries.listByTransaction(original.id);
      for (const entry of originalEntries) {
        const account = await this.requireAccount(tx, entry.accountId);
        if (account.type === "credit_card") return fail("CONFLICT", "Reversão em conta de cartão pode divergir da fatura; use estorno vinculado quando aplicável");
        this.assertAfterOpening(account, input.occurredOn);
      }
      if (original.kind === "expense" && related.some(item => item.kind === "refund")) return fail("CONFLICT", "Despesa com reembolso não pode ser revertida");
      const reversal: Transaction = { ...this.transactionFrom({ occurredOn: input.occurredOn, description: `Reversão: ${original.description}`, notes: input.reason, source: audit.source }, "adjustment", original.id, `${key}:reversal`, null), counterpartyName: null };
      await tx.transactions.save(reversal);
      for (const entry of originalEntries) await tx.entries.add({ transactionId: reversal.id, accountId: entry.accountId, amountMinor: -entry.amountMinor });
      for (const allocation of await tx.allocations.listByTransaction(original.id)) await tx.allocations.addMany([{ transactionId: reversal.id, categoryId: allocation.categoryId, amountMinor: -allocation.amountMinor }]);
      let replacement: Transaction | null = null;
      if (input.replacement) {
        const command = input.replacement;
        if (command.kind === "income") replacement = await this.persistIncome(tx, { ...command, source: audit.source }, `${key}:replacement`);
        else if (command.kind === "expense") replacement = await this.persistExpense(tx, { ...command, source: audit.source }, `${key}:replacement`);
        else replacement = await this.persistTransfer(tx, { ...command, source: audit.source }, `${key}:replacement`);
      }
      await tx.revisions.add({ id: id(), transactionId: reversal.id, revisionNumber: 1, reason: input.reason, actor: audit.actor, source: audit.source, metadata: {}, allocations: null, createdAt: new Date().toISOString() });
      return { reversal, replacement };
    });
  }

  async createTransfer(input: CreateTransferInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createTransfer", key, input, tx => this.persistTransfer(tx, input, key));
  }

  async createCreditPurchase(input: CreateCreditPurchaseInput, key: string): Promise<Persisted<{ transaction: Transaction; plan: InstallmentPlan; items: StatementItem[] }>> {
    return this.idempotent("createCreditPurchase", key, input, async tx => {
      const { card, settings, total, allocations, dates } = await this.prepareCreditPurchase(tx, input);
      const transaction = this.transactionFrom(input, "expense", null, key, "credit"); await tx.transactions.save(transaction);
      await tx.entries.add({ transactionId: transaction.id, accountId: card.id, amountMinor: -total });
      await tx.allocations.addMany(allocations.map(a => ({ transactionId: transaction.id, categoryId: a.categoryId, amountMinor: a.amountMinor })));
      const plan = { id: id(), purchaseTransactionId: transaction.id, totalAmountMinor: total, installmentCount: input.installmentCount }; await tx.installmentPlans.save(plan);
      const split = splitInstallments(total, input.installmentCount), statements = await Promise.all(split.map((_, n) => this.ensureStatement(tx, card.id, dates.closingOn, dates.cycleStartOn, settings.closingDay, settings.dueDay, n)));
      const items = await tx.statements.addItems(split.map((amountMinor, index) => ({ statementId: statements[index]!.id, sourceTransactionId: transaction.id, installmentPlanId: plan.id, installmentNumber: index + 1, itemType: "purchase", amountMinor, description: `${input.description} (${index + 1}/${input.installmentCount})` })));
      return { transaction, plan, items };
    });
  }

  async createStatementAdjustment(input: CreateStatementAdjustmentInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createStatementAdjustment", key, input, async tx => {
      const { statement: existing, card, category, amount, planned } = await this.prepareStatementAdjustment(tx, input);
      const statement = existing ?? await this.ensureStatement(tx, card.id, planned!.dates.closingOn, planned!.dates.cycleStartOn, planned!.settings.closingDay, planned!.settings.dueDay, 0);
      const transaction = this.transactionFrom(input, "expense", null, key, "credit");
      await tx.transactions.save(transaction);
      await tx.entries.add({ transactionId: transaction.id, accountId: card.id, amountMinor: -amount });
      await tx.allocations.addMany([{ transactionId: transaction.id, categoryId: category.id, amountMinor: -amount }]);
      await tx.statements.addItems([{ statementId: statement.id, sourceTransactionId: transaction.id, installmentPlanId: null, installmentNumber: null, itemType: "adjustment", amountMinor: amount, description: input.description }]);
      return transaction;
    });
  }

  async createCashback(input: CreateCashbackInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createCashback", key, input, async tx => {
      const { account, statement } = await this.prepareCashback(tx, input);
      const amount = asMinor(input.amountMinor);
      const transaction = this.transactionFrom(input, "income", null, key, input.cardStatementId ? "credit" : null); await tx.transactions.save(transaction);
      await tx.entries.add({ transactionId: transaction.id, accountId: account.id, amountMinor: amount });
      await tx.allocations.addMany([{ transactionId: transaction.id, categoryId: input.categoryId, amountMinor: amount }]);
      if (statement) await tx.statements.addItems([{ statementId: statement.id, sourceTransactionId: transaction.id, installmentPlanId: null, installmentNumber: null, itemType: "cashback", amountMinor: -amount, description: input.description }]);
      return transaction;
    });
  }

  async createRefund(input: CreateRefundInput, key: string): Promise<Persisted<Transaction>> {
    return this.idempotent("createRefund", key, input, async tx => {
      const { original, account, amount, allocations: refundAllocations, target } = await this.prepareRefund(tx, input);
      const transaction = this.transactionFrom(input, "refund", original.id, key, original.paymentMethod);
      await tx.transactions.save(transaction); await tx.entries.add({ transactionId: transaction.id, accountId: input.accountId, amountMinor: amount });
      await tx.allocations.addMany(refundAllocations.map(a => ({ transactionId: transaction.id, categoryId: a.categoryId, amountMinor: a.amountMinor })));
      if (account.type === "credit_card") {
        const settings = await tx.cards.getSettings(account.id); if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada");
        const statement = target!.statement ?? await this.ensureStatement(tx, account.id, target!.plan!.closingOn, target!.plan!.cycleStartOn, settings.closingDay, settings.dueDay, 0);
        await tx.statements.addItems([{ statementId: statement.id, sourceTransactionId: transaction.id, installmentPlanId: null, installmentNumber: null, itemType: "refund", amountMinor: -amount, description: input.description }]);
      }
      return transaction;
    });
  }

  async createStatement(input: CreateStatementInput): Promise<Statement> {
    return this.repository.transaction(async tx => {
      const card = await this.requireAccount(tx, input.cardAccountId); if (card.type !== "credit_card") fail("INVALID_ACCOUNT_TYPE", "Fatura exige cartão");
      if (input.cycleStartOn >= input.closingOn || input.dueOn < input.closingOn) fail("VALIDATION_ERROR", "Datas do ciclo inválidas");
      const existing = await tx.statements.findByClosingDate(card.id, input.closingOn); if (existing) return existing;
      await this.assertNoStatementOverlap(tx, card.id, input.cycleStartOn, input.closingOn);
      const statement: Statement = { ...input, id: id(), status: "open" }; await tx.statements.save(statement); return statement;
    });
  }

  async closeStatement(statementId: UUID, key: string): Promise<Persisted<Statement>> {
    return this.idempotent("closeStatement", key, { statementId }, async tx => {
      const statement = await tx.statements.get(statementId); if (!statement) return fail("NOT_FOUND", "Fatura não encontrada");
      if (statement.status !== "open") return fail("CONFLICT", "Somente fatura aberta pode ser fechada");
      const updated = { ...statement, status: "closed" as const }; await tx.statements.save(updated); return updated;
    });
  }

  async closeAutomaticStatements(throughDate: string): Promise<Statement[]> {
    return this.repository.transaction(async tx => {
      const closed: Statement[] = [];
      for (const account of await tx.accounts.list()) {
        if (account.type !== "credit_card" || (await tx.cards.getSettings(account.id))?.billingMode !== "automatic") continue;
        for (const statement of await tx.statements.list(account.id)) if (statement.status === "open" && statement.closingOn <= throughDate) {
          const updated = { ...statement, status: "closed" as const }; await tx.statements.save(updated); closed.push(updated);
        }
      }
      return closed;
    });
  }

  async closeDueAutomaticStatements(nowIso: string): Promise<{ closedCount: number; checkedAt: string }> {
    const instant = new Date(nowIso);
    if (!Number.isFinite(instant.getTime()) || !/^\d{4}-\d\d-\d\dT/.test(nowIso)) fail("VALIDATION_ERROR", "Informe um instante ISO válido");
    return this.repository.transaction(async tx => {
      let closedCount = 0;
      for (const account of await tx.accounts.list()) {
        if (account.type !== "credit_card") continue;
        const settings = await tx.cards.getSettings(account.id);
        if (!settings || settings.billingMode !== "automatic") continue;
        let today: string;
        try {
          const parts = new Intl.DateTimeFormat("en-CA", { timeZone: settings.billingTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
          const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
          today = `${date.year}-${date.month}-${date.day}`;
        } catch { continue; }
        for (const statement of await tx.statements.list(account.id)) {
          if (statement.status !== "open" || statement.closingOn > today) continue;
          await tx.statements.save({ ...statement, status: "closed" }); closedCount++;
        }
      }
      return { closedCount, checkedAt: instant.toISOString() };
    });
  }

  async payStatement(input: PayStatementInput, key: string): Promise<Persisted<{ transaction: Transaction; payment: StatementPayment }>> {
    return this.idempotent("payStatement", key, input, async tx => {
      const { statement, card, bank, amount, due } = await this.prepareStatementPayment(tx, input);
      const transaction = this.transactionFrom(input, "transfer", null, key, "bank_transfer"); await tx.transactions.save(transaction);
      await tx.entries.add({ transactionId: transaction.id, accountId: bank.id, amountMinor: -amount }); await tx.entries.add({ transactionId: transaction.id, accountId: card.id, amountMinor: amount });
      const payment = { id: id(), statementId: statement.id, transferTransactionId: transaction.id, amountMinor: amount }; await tx.payments.save(payment);
      const remaining = due - amount;
      await tx.statements.save({ ...statement, status: remaining === 0n ? "paid" : "partially_paid" });
      return { transaction, payment };
    });
  }

  async accountBalance(id: UUID, through?: string): Promise<Minor> { return this.read(async tx => { const account = await this.requireAccount(tx, id); return this.balanceAt(tx, account, through); }); }

  async listInstitutions(): Promise<Institution[]> { return this.read(tx => tx.institutions.list()); }

  async listAccounts(through?: string): Promise<Array<Account & { balanceMinor: Minor; availableCreditMinor?: Minor | null; hasUnallocatedOpeningDebt?: boolean }>> {
    return this.read(tx => this.accountsWithBalance(tx, through));
  }

  private async cardSettingsById(tx: TransactionContext, accounts: Account[]) {
    return new Map((accounts.some(account => account.type === "credit_card") ? await tx.cards.listSettings() : []).map(row => [row.accountId, row]));
  }

  private async accountsWithBalance(tx: TransactionContext, through?: string, known?: { accounts: Account[]; settings: Map<UUID, CardSettings>; balances: Map<UUID, Minor> }) {
    const accounts = known?.accounts ?? await tx.accounts.list(), balances = known?.balances ?? await tx.accounts.balances(through);
    const settings = known?.settings ?? await this.cardSettingsById(tx, accounts);
    const linkedDebts = new Set(accounts.some(account => account.type === "credit_card" && !account.isArchived && account.openingBalanceMinor < 0n) ? await tx.statements.openingDebtCards() : []);
    return accounts.map(account => {
      const balanceMinor = through && through < account.openingDate ? 0n : account.openingBalanceMinor + (balances.get(account.id) ?? 0n);
      if (account.type !== "credit_card") return { ...account, balanceMinor };
      const limit = settings.get(account.id)?.creditLimitMinor ?? null;
      return { ...account, balanceMinor, hasUnallocatedOpeningDebt: !account.isArchived && account.openingBalanceMinor < 0n && !linkedDebts.has(account.id),
        availableCreditMinor: limit === null ? null : limit + balanceMinor };
    });
  }

  async cardSettings(accountId: UUID): Promise<CardSettings & { accountId: UUID }> {
    return this.read(async tx => {
      const account = await this.requireAccount(tx, accountId); if (account.type !== "credit_card") return fail("INVALID_ACCOUNT_TYPE", "Configuração exige conta de cartão");
      const settings = await tx.cards.getSettings(accountId); if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada");
      return settings;
    });
  }

  async listCategories(): Promise<Category[]> { return this.read(tx => tx.categories.list()); }

  /**
   * Filters look at the effective transaction, after corrections. An account matches either side of a transfer,
   * and search ignores case and accents in description, counterparty and notes. The limit keeps the newest matches.
   */
  async transactionHistory(from: string, to: string, filter: HistoryFilter = {}): Promise<TransactionHistory> {
    return this.read(async tx => {
      if (filter.accountId) await this.requireAccount(tx, filter.accountId);
      if (filter.categoryId && !await tx.categories.get(filter.categoryId)) return fail("NOT_FOUND", "Categoria não encontrada");
      return this.historyFor(tx, { from, to, accountId: filter.accountId }, await tx.accounts.list(), await tx.categories.list(), filter);
    });
  }

  /** Effective transactions by ID, for reading back what was just written. */
  async transactionsById(ids: UUID[]): Promise<TransactionHistory> {
    return this.read(async tx => this.historyFor(tx, { ids }, await tx.accounts.list(), await tx.categories.list()));
  }

  private async historyFor(tx: TransactionContext, selection: HistorySelection, accountRows: Account[], categoryRows: Category[], filter: HistoryFilter = {}): Promise<TransactionHistory> {
    return this.describeHistory(await tx.history.load(selection), accountRows, categoryRows, filter);
  }

  private describeHistory(data: HistoryData, accountRows: Account[], categoryRows: Category[], filter: HistoryFilter = {}): TransactionHistory {
    const accounts = new Map(accountRows.map(row => [row.id, row])), categories = new Map(categoryRows.map(row => [row.id, row]));
    const entriesOf = groupBy(data.entries, row => row.transactionId), allocationsOf = groupBy(data.allocations, row => row.transactionId);
    const revisionsOf = groupBy(data.revisions, row => row.transactionId), relatedOf = groupBy(data.related, row => row.relatedTransactionId);
    const committed = new Set(data.committedIds);
    const search = filter.search ? searchable(filter.search.trim()) : "";
    const result: TransactionHistory = [];
    for (const transaction of data.transactions) {
      if (filter.limit !== undefined && result.length >= filter.limit) break;
      const revisions = (revisionsOf.get(transaction.id) ?? []).sort((a, b) => a.revisionNumber - b.revisionNumber);
      const effective = revisions.reduce((value, revision) => ({ ...value, ...revision.metadata }), transaction);
      if (search && ![effective.description, effective.counterpartyName, effective.notes].some(text => text && searchable(text).includes(search))) continue;
      const entries = (entriesOf.get(transaction.id) ?? []).map(entry => {
        const account = accounts.get(entry.accountId);
        if (!account || account.isArchived) return fail("NOT_FOUND", "Conta não encontrada ou arquivada");
        return { ...entry, accountName: account.name, accountType: account.type, currency: account.currency };
      });
      if (filter.accountId && !entries.some(entry => entry.accountId === filter.accountId)) continue;
      const revised = [...revisions].reverse().find(revision => revision.allocations !== null)?.allocations;
      const allocations = (revised ?? allocationsOf.get(transaction.id) ?? []).map((allocation: { id?: UUID; categoryId: UUID | null; amountMinor: Minor }) => {
        const category = allocation.categoryId ? categories.get(allocation.categoryId) : undefined;
        return { ...(allocation.id ? { id: allocation.id } : {}), categoryId: allocation.categoryId, amountMinor: allocation.amountMinor, categoryName: category?.name ?? null, categoryType: category?.type ?? null };
      });
      if (filter.categoryId && !allocations.some(allocation => allocation.categoryId === filter.categoryId)) continue;
      const { idempotencyKey: _idempotencyKey, ...publicTransaction } = effective;
      const related = relatedOf.get(transaction.id) ?? [];
      const reversedByTransactionIds = related.filter(item => item.kind === "adjustment").map(item => item.id);
      const canReverse = ["income", "expense", "transfer"].includes(transaction.kind) && transaction.paymentMethod !== "credit" && !committed.has(transaction.id)
        && !related.length && !entries.some(entry => entry.accountType === "credit_card");
      const investmentFlow = investmentTransfer(transaction.kind, entries, entry => entry.accountType)?.flow;
      result.push({ ...publicTransaction, ...(investmentFlow ? { investmentFlow } : {}), revisions: revisions.map(({ id, revisionNumber, reason, actor, source, createdAt }) => ({ id, revisionNumber, reason, actor, source, createdAt })), reversalOfTransactionId: transaction.kind === "adjustment" ? transaction.relatedTransactionId : null, reversedByTransactionIds, canReverse, entries, allocations });
    }
    return result;
  }

  async statementDetail(statementId: UUID) {
    return this.read(async tx => {
      const statement = await tx.statements.get(statementId); if (!statement) return fail("NOT_FOUND", "Fatura não encontrada");
      const card = await this.requireAccount(tx, statement.cardAccountId);
      const { items, payments } = await tx.statements.details([statementId]);
      return this.describeStatement(statement, card, await tx.cards.getSettings(card.id), items, payments);
    });
  }

  private describeStatement(statement: Statement, card: Account, settings: CardSettings | null, items: StatementItem[], payments: StatementPayment[]) {
    return { ...statement, items, payments, ...this.statementPosition(statement, card, settings, statementBilled(statement, items), payments.reduce((sum, payment) => sum + payment.amountMinor, 0n)) };
  }

  private statementPosition(statement: Statement, card: Account, settings: CardSettings | null, billedMinor: Minor, paidMinor: Minor) {
    const remainingMinor = billedMinor - paidMinor;
    const localToday = civilDateFormat(settings?.billingTimezone ?? "UTC").format(new Date());
    const status = statement.status === "open" ? "open" : remainingMinor <= 0n ? "paid" : localToday > statement.dueOn ? "overdue" : paidMinor > 0n ? "partially_paid" : "closed";
    return { status: status as Statement["status"], cardAccountName: card.name, currency: card.currency, billedMinor, paidMinor, remainingMinor, creditBalanceMinor: remainingMinor < 0n ? -remainingMinor : 0n };
  }

  /** The statements of `statementForecast`, with items and payments, from a single snapshot. */
  async statementDetails(selection: StatementSelection) {
    return this.read(async tx => this.statementDetailsFor(tx, await tx.accounts.list(), selection));
  }

  private async statementDetailsFor(tx: TransactionContext, accountRows: Account[], selection: StatementSelection) {
    const selected = await this.selectStatements(tx, accountRows, selection);
    if (!selected.length) return [];
    const accounts = new Map(accountRows.map(row => [row.id, row])), settings = new Map((await tx.cards.listSettings()).map(row => [row.accountId, row]));
    const { items, payments } = await tx.statements.details(selected.map(row => row.id));
    const itemsOf = groupBy(items, row => row.statementId), paymentsOf = groupBy(payments, row => row.statementId);
    return selected.map(({ itemCount: _items, itemsMinor: _billed, paymentCount: _payments, paidMinor: _paid, ...statement }) => {
      const card = accounts.get(statement.cardAccountId);
      if (!card || card.isArchived) return fail("NOT_FOUND", "Conta não encontrada ou arquivada");
      return this.describeStatement(statement, card, settings.get(card.id) ?? null, itemsOf.get(statement.id) ?? [], paymentsOf.get(statement.id) ?? []);
    });
  }

  private async selectStatements(tx: TransactionContext, accounts: Account[], { from, to, includePending = false, includeOpeningDebtTargets = false }: StatementSelection, totals?: StatementTotals[]) {
    const cards = accounts.filter(account => account.type === "credit_card");
    if (!cards.length) return [];
    const statementsOf = groupBy(totals ?? await tx.statements.totals(), row => row.cardAccountId);
    const selected: StatementTotals[] = [];
    for (const account of cards) {
      const statements = statementsOf.get(account.id) ?? [];
      const source = includeOpeningDebtTargets && !account.isArchived
        ? statements.find(statement => statement.status === "open" && statement.openingDebtMinor != null)
        : undefined;
      for (const statement of statements) {
        const isEmptyCorrectionTarget = source && statement.status === "closed" && statement.closingOn < source.closingOn;
        if (!isEmptyCorrectionTarget && statement.openingDebtMinor == null && statement.itemCount === 0 && statement.paymentCount === 0) continue;
        const billed = (statement.openingDebtMinor ?? 0n) + statement.itemsMinor;
        if ((statement.dueOn < from || statement.dueOn > to) && !(includePending && billed > statement.paidMinor)) continue;
        selected.push(statement);
      }
    }
    return selected.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  }

  async availableCredit(cardAccountId: UUID): Promise<Minor | null> {
    return this.read(async tx => {
      const card = await this.requireAccount(tx, cardAccountId); if (card.type !== "credit_card") fail("INVALID_ACCOUNT_TYPE", "Limite disponível exige cartão");
      const settings = await tx.cards.getSettings(card.id); if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada");
      return settings.creditLimitMinor === null ? null : settings.creditLimitMinor + await this.balanceAt(tx, card);
    });
  }

  async balancesByCurrency(through?: string): Promise<Record<string, string>> {
    return this.read(async tx => {
      const totals = new Map<string, Minor>();
      for (const account of await tx.accounts.list()) if (!through || through >= account.openingDate) totals.set(account.currency, (totals.get(account.currency) ?? 0n) + await this.balanceAt(tx, account, through));
      return Object.fromEntries([...totals].map(([currency, amount]) => [currency, amount.toString()]));
    });
  }

  async statementForecast(from: string, to: string, includePending = false, includeOpeningDebtTargets = false): Promise<Record<string, Array<{ statementId: UUID; dueOn: string; billedMinor: string; paidMinor: string; remainingMinor: string }>>> {
    return this.read(async tx => {
      const accounts = await tx.accounts.list(), currencies = new Map(accounts.map(account => [account.id, account.currency]));
      const forecast: Record<string, Array<{ statementId: UUID; dueOn: string; billedMinor: string; paidMinor: string; remainingMinor: string }>> = {};
      for (const { id, cardAccountId, dueOn, openingDebtMinor, itemsMinor, paidMinor } of await this.selectStatements(tx, accounts, { from, to, includePending, includeOpeningDebtTargets })) {
        const billed = (openingDebtMinor ?? 0n) + itemsMinor;
        (forecast[currencies.get(cardAccountId)!] ??= []).push({ statementId: id, dueOn, billedMinor: billed.toString(), paidMinor: paidMinor.toString(), remainingMinor: (billed - paidMinor).toString() });
      }
      return forecast;
    });
  }

  async monthlyReport(from: string, to: string): Promise<Record<string, { incomeMinor: string; expenseMinor: string; netMinor: string }>> {
    return this.read(async tx => this.reportTotals(this.economicProjection(await tx.reporting.load({ from, to })), from, to));
  }

  async categoryReport(from: string, to: string): Promise<CategoryReport[]> {
    return this.read(async tx => {
      const data = await tx.reporting.load({ from, to });
      return this.categoryTotals(data, this.economicProjection(data), from, to);
    });
  }

  private categoryTotals(data: ReportingData, projection: EconomicProjection, from: string, to: string): CategoryReport[] {
    const categories = new Map(data.categories.map(category => [category.id, category.name]));
    const grouped = new Map<string, { currency: "BRL"; categoryId: UUID | null; categoryName: string | null; income: bigint; expense: bigint }>();
    for (const row of projection) {
      if (row.date < from || row.date > to) continue;
      const key = `${row.currency}:${row.categoryId ?? "uncategorized"}`;
      const group = grouped.get(key) ?? { currency: row.currency, categoryId: row.categoryId, categoryName: row.categoryId ? categories.get(row.categoryId) ?? null : null, income: 0n, expense: 0n };
      group.income += row.income; group.expense += row.expense; grouped.set(key, group);
    }
    return [...grouped.values()].map(({ income, expense, ...row }) => ({ ...row, incomeMinor: income.toString(), expenseMinor: expense.toString(), netMinor: (income - expense).toString() }));
  }

  async reportTrends(from: string, to: string): Promise<ReportTrend[]> {
    return this.read(async tx => {
      const data = await tx.reporting.load({ from: summaryWindow(from, reportPeriods(from, to)[0]!.to), to });
      return this.trendsFrom(tx, data, this.economicProjection(data), from, to);
    });
  }

  /** What the reports screen shows beyond the panel: trends, daily spending and the previous period. */
  async reportDetails({ from, to, trendsFrom, previous }: Period & { trendsFrom: string; previous?: Period }): Promise<ReportDetails> {
    return this.read(async tx => {
      const start = [from, summaryWindow(trendsFrom, reportPeriods(trendsFrom, to)[0]!.to), ...(previous ? [previous.from] : [])].sort()[0]!;
      const data = await tx.reporting.load({ from: start, to }), projection = this.economicProjection(data);
      return {
        trends: await this.trendsFrom(tx, data, projection, trendsFrom, to), days: this.dailyTotals(projection, from, to),
        previous: previous ? { categories: this.categoryTotals(data, projection, previous.from, previous.to), days: this.dailyTotals(projection, previous.from, previous.to) } : null,
      };
    });
  }

  private async trendsFrom(tx: TransactionContext, data: ReportingData, projection: EconomicProjection, from: string, to: string): Promise<ReportTrend[]> {
    const result: ReportTrend[] = [];
    const portfolio = await this.loadPortfolio(tx, data, to);
    for (const period of reportPeriods(from, to)) {
      const wealth = BigInt(this.summaryFromData(data, projection, period.from, period.to).balancesByCurrency.BRL ?? 0);
      const investments = await this.investmentSummary(tx, data, period.from, period.to, projection, wealth, portfolio);
      result.push({
        ...period, categories: this.categoryTotals(data, projection, period.from, period.to),
        ...(investments?.accounts.length ? { investments: {
          knownFinancialWealthMinor: investments.knownFinancialWealthMinor, incomplete: investments.portfolio.incomplete,
          investedMinor: (BigInt(investments.portfolio.strategic.amountMinor) + BigInt(investments.portfolio.reserve.amountMinor)).toString(),
          contributionMinor: investments.consolidated.contributionMinor, cashReturnMinor: investments.consolidated.cashReturnMinor,
          incomeMinor: investments.consolidated.activity?.incomeMinor ?? "0", realizedMinor: investments.consolidated.activity?.realizedMinor ?? "0",
        } } : {}),
      });
    }
    return result;
  }

  async dailySpending(from: string, to: string): Promise<DailySpending[]> {
    return this.read(async tx => this.dailyTotals(this.economicProjection(await tx.reporting.load({ from, to })), from, to));
  }

  private dailyTotals(projection: EconomicProjection, from: string, to: string): DailySpending[] {
    const days = new Map<string, Minor>();
    for (const row of projection) {
      if (row.expense === 0n || row.date < from || row.date > to) continue;
      days.set(row.date, (days.get(row.date) ?? 0n) + row.expense);
    }
    return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, expenseMinor: amount.toString() }));
  }

  async spendingReport(from: string, to: string, accountId?: UUID): Promise<SpendingReport> {
    return this.read(async tx => {
      let scope: Set<UUID> | undefined;
      if (accountId) {
        const account = await this.requireAccount(tx, accountId);
        if (account.type === "credit_card") fail("INVALID_ACCOUNT_TYPE", "Selecione uma conta para consultar os gastos");
        scope = new Set([accountId, ...await tx.cards.listReportingCards(accountId)]);
      }
      const data = await tx.reporting.load({ from, to });
      const names = new Map(data.categories.map(category => [category.id, category.name]));
      const categories = new Map<UUID | null, Minor>();
      const methods = new Map<SpendingReport["paymentMethods"][number]["method"], Minor>();
      for (const row of this.economicProjection(data)) {
        if (row.expense === 0n || row.date < from || row.date > to) continue;
        if (scope && !row.entries.some(entry => scope.has(entry.accountId))) continue;
        categories.set(row.categoryId, (categories.get(row.categoryId) ?? 0n) + row.expense);
        if (row.kind !== "expense") continue;
        const payment = row.paymentMethod;
        const method = payment === "credit" || payment === "debit" || payment === "pix" ? payment : "other";
        methods.set(method, (methods.get(method) ?? 0n) + row.expense);
      }
      return {
        categories: [...categories].filter(([, amount]) => amount !== 0n).map(([categoryId, amount]) => ({
          categoryId, categoryName: categoryId ? names.get(categoryId) ?? null : null, amountMinor: amount.toString(),
        })),
        paymentMethods: [...methods].map(([method, amount]) => ({ method, amountMinor: amount.toString() })),
      };
    });
  }

  async listReversalsFor(transactionId: UUID): Promise<UUID[]> {
    return this.read(async tx => (await tx.transactions.listRelated(transactionId)).filter(item => item.kind === "adjustment").map(item => item.id));
  }

  async monthlySummary(from: string, to: string) {
    return this.read(async tx => {
      const data = await tx.reporting.load({ from: summaryWindow(from, to), to });
      return this.summaryWithInvestments(tx, data, this.economicProjection(data), from, to);
    });
  }

  private async summaryWithInvestments(tx: TransactionContext, data: ReportingData, projection: EconomicProjection, from: string, to: string) {
    const summary = this.summaryFromData(data, projection, from, to);
    const investments = await this.investmentSummary(tx, data, from, to, projection, BigInt(summary.balancesByCurrency.BRL ?? 0));
    return { ...summary, ...(investments ? { investments } : {}) };
  }

  async monthlySeries(from: string, to: string, cycleStartDay = 1) {
    return this.read(async tx => {
      const data = await tx.reporting.load({ from, to });
      return this.seriesFrom(data, this.economicProjection(data), from, to, cycleStartDay);
    });
  }

  private seriesFrom(data: ReportingData, projection: EconomicProjection, from: string, to: string, cycleStartDay?: number) {
    return reportPeriods(from, to, cycleStartDay).map(period => this.summaryFromData(data, projection, period.from, period.to));
  }

  /** Summary, categories and series of the panel from a single snapshot. */
  async dashboardReport({ from, to, seriesFrom, cycleStartDay }: Period & { seriesFrom: string; cycleStartDay?: number }) {
    return this.read(async tx => {
      const window = summaryWindow(from, to);
      const data = await tx.reporting.load({ from: seriesFrom < window ? seriesFrom : window, to }), projection = this.economicProjection(data);
      return {
        summary: await this.summaryWithInvestments(tx, data, projection, from, to),
        categories: this.categoryTotals(data, projection, from, to),
        series: this.seriesFrom(data, projection, seriesFrom, to, cycleStartDay),
      };
    });
  }

  /** Registers and pending items behind the Web screens, from a single snapshot. */
  async workspaceReferences({ transactions, statements, forecasts }: { transactions?: Period | { latest: number }; statements: StatementSelection; forecasts: Period }) {
    return this.read(async tx => {
      const accounts = await this.accountsWithBalance(tx), categories = await tx.categories.list();
      return {
        accounts, categories, institutions: await tx.institutions.list(),
        transactions: transactions ? await this.historyFor(tx, "latest" in transactions ? { ...transactions, from: "0001-01-01", to: todayInBrazil() } : transactions, accounts, categories) : [],
        statements: await this.statementDetailsFor(tx, accounts, statements),
        forecasts: await this.forecastsFor(tx, forecasts.from, forecasts.to, undefined, true),
      };
    });
  }

  /** Compact answer to "how are my finances": balances, results, spending, statements to pay and planned expenses. */
  async financialOverview(from: string, to: string, { includeTransactions = false, cycleStartDay }: { includeTransactions?: boolean; cycleStartDay?: number } = {}) {
    return this.read(async tx => {
      const firstMonth = addMonths(to, -5, 1), window = summaryWindow(from, to);
      const seriesFrom = cycleStartDay === undefined ? firstMonth : financialCycleAt(firstMonth, cycleStartDay).from;
      const [data, balances, cardSettings, totals, forecasts, history] = await Promise.all([
        tx.reporting.load({ from: seriesFrom < window ? seriesFrom : window, to }), tx.accounts.balances(), tx.cards.listSettings(), tx.statements.totals(),
        this.forecastsFor(tx, from, to, undefined, true), includeTransactions ? tx.history.load({ from, to }) : null,
      ]);
      const projection = this.economicProjection(data), settings = new Map(cardSettings.map(row => [row.accountId, row]));
      const accounts = await this.accountsWithBalance(tx, undefined, { accounts: data.accounts, settings, balances }), cards = new Map(accounts.map(row => [row.id, row]));
      const statements = await this.selectStatements(tx, accounts, { from, to, includePending: true }, totals);
      return {
        accounts, summary: await this.summaryWithInvestments(tx, data, projection, from, to),
        categories: this.categoryTotals(data, projection, from, to), series: this.seriesFrom(data, projection, seriesFrom, to, cycleStartDay),
        statements: statements.map(row => ({ ...row, ...this.statementPosition(row, cards.get(row.cardAccountId)!, settings.get(row.cardAccountId) ?? null, (row.openingDebtMinor ?? 0n) + row.itemsMinor, row.paidMinor) })),
        forecasts,
        ...(history && { transactions: this.describeHistory(history, data.accounts, data.categories) }),
      };
    });
  }

  /** Investment records up to a date. Periods that end earlier reuse them. */
  private async loadPortfolio(tx: TransactionContext, data: ReportingData, to: string) {
    const settings = await tx.reserveSettings.get();
    if (!settings.version && !data.accounts.some(account => account.type === "investment")) return null;
    const events = await tx.investments.events(undefined, to);
    return { settings, events, assets: events.length ? await tx.investments.assets() : [], positions: new Map<UUID, StoredInvestmentPosition[]>() };
  }

  private async investmentSummary(tx: TransactionContext, data: ReportingData, from: string, to: string,
    projection: EconomicProjection, wealth: bigint, shared?: Awaited<ReturnType<FinanceService["loadPortfolio"]>>): Promise<InvestmentSummary | undefined> {
    const brokers = data.accounts.filter(account => account.type === "investment");
    const records = shared === undefined ? await this.loadPortfolio(tx, data, to) : shared;
    if (!records) return;
    const { settings, assets } = records;
    const emptyScope = () => ({
      hasActivity: false, purchases: 0n, exits: 0n, income: 0n, realized: 0n,
      cashMinor: 0n, contributionCount: 0, contributionMinor: 0n, cashReturnCount: 0, cashReturnMinor: 0n,
      openingByCategory: {} as Partial<Record<keyof NonNullable<Account["openingInvestments"]>, bigint>>,
    });
    const consolidated = emptyScope();
    const scopes = new Map(brokers.map(account => [account.id, emptyScope()]));
    const accounts = new Map(data.accounts.map(account => [account.id, account]));
    const transactions = new Map(data.transactions.map(transaction => [transaction.id, transaction]));
    const transfers = new Map<UUID, ReportingData["entries"]>();
    let bankCashMinor = 0n, checkingCashMinor = 0n;

    for (const account of data.accounts) {
      const scope = scopes.get(account.id);
      if (account.openingDate <= to) {
        if (scope) scope.cashMinor = account.openingBalanceMinor;
        if (isBank(account.type)) bankCashMinor += account.openingBalanceMinor;
        if (account.type === "checking") checkingCashMinor += account.openingBalanceMinor;
      }
      if (scope) for (const [category, value] of Object.entries(account.openingInvestments ?? {})) {
        const key = category as keyof typeof scope.openingByCategory;
        const amount = BigInt(value);
        scope.openingByCategory[key] = amount;
        consolidated.openingByCategory[key] = (consolidated.openingByCategory[key] ?? 0n) + amount;
      }
    }
    for (const { accountId, occurredOn, amountMinor } of data.movements) {
      const account = accounts.get(accountId);
      if (!account || occurredOn > to || occurredOn < account.openingDate) continue;
      const scope = scopes.get(accountId);
      if (scope) scope.cashMinor += amountMinor;
      if (isBank(account.type)) bankCashMinor += amountMinor;
      if (account.type === "checking") checkingCashMinor += amountMinor;
    }
    for (const entry of data.entries) {
      const transaction = transactions.get(entry.transactionId);
      if (transaction?.kind !== "transfer" || transaction.isReversed || transaction.occurredOn < from || transaction.occurredOn > to) continue;
      const entries = transfers.get(transaction.id) ?? [];
      entries.push(entry);
      transfers.set(transaction.id, entries);
    }
    for (const entries of transfers.values()) {
      const transfer = investmentTransfer("transfer", entries, entry => accounts.get(entry.accountId)?.type);
      if (!transfer) continue;
      for (const scope of [scopes.get(transfer.broker.accountId)!, consolidated]) {
        if (transfer.flow === "contribution") {
          scope.contributionCount++;
          scope.contributionMinor += transfer.broker.amountMinor;
        } else {
          scope.cashReturnCount++;
          scope.cashReturnMinor -= transfer.broker.amountMinor;
        }
      }
    }
    for (const scope of scopes.values()) consolidated.cashMinor += scope.cashMinor;
    const events = shared === undefined ? records.events : records.events.filter(row => row.on <= to);
    for (const { accountId, on, action, effect } of events) {
      if (on < from || (action.kind !== "buy" && action.kind !== "exit" && action.kind !== "payment")) continue;
      for (const scope of [scopes.get(accountId)!, consolidated]) {
        scope.hasActivity = true;
        if (action.kind === "buy") scope.purchases -= BigInt(effect.cashMinor);
        if (action.kind === "exit") scope.exits += BigInt(effect.cashMinor);
        if (action.kind === "payment") scope.income += BigInt(effect.realizedMinor);
        scope.realized += BigInt(effect.realizedMinor);
      }
    }
    const serialize = (scope: ReturnType<typeof emptyScope>): InvestmentScope => ({
      activity: scope.hasActivity ? {
        purchasesMinor: scope.purchases.toString(), exitsMinor: scope.exits.toString(),
        incomeMinor: scope.income.toString(), realizedMinor: scope.realized.toString(),
      } : null,
      contributionCount: scope.contributionCount, cashReturnCount: scope.cashReturnCount,
      cashMinor: scope.cashMinor.toString(), contributionMinor: scope.contributionMinor.toString(),
      cashReturnMinor: scope.cashReturnMinor.toString(),
      openingByCategory: Object.fromEntries(Object.entries(scope.openingByCategory).map(([category, amount]) => [category, amount.toString()])),
    });
    const portfolio = emptyPortfolio();
    const positions = new Map((await tx.investmentPositions.latest(to)).map(row => [row.accountId, row]));
    const detailed = new Set(events.map(row => row.accountId));
    for (const accountId of detailed) {
      const first = events.find(row => row.accountId === accountId)!;
      const stored = records.positions.get(accountId) ?? await tx.investmentPositions.list(accountId);
      records.positions.set(accountId, stored);
      const base = stored.filter(row => row.referenceOn <= first.on)
        .sort((a, b) => b.referenceOn.localeCompare(a.referenceOn))[0];
      if (base) positions.set(accountId, base);
      else positions.delete(accountId);
    }
    // A statement replaces broker cash through its date. Later transfers remain in the ledger.
    for (const { accountId, occurredOn, amountMinor } of data.movements) {
      const position = positions.get(accountId);
      if (position && !position.usesOpeningCash && !detailed.has(accountId) && occurredOn >= accounts.get(accountId)!.openingDate && occurredOn <= position.referenceOn) wealth -= amountMinor;
    }
    const { asOf, months, expensesFrom, expensesBefore } = essentialPeriod(to);
    const details: InvestmentSummary["accounts"] = [];
    for (const account of brokers) {
      const { id: accountId, name, openingDate } = account;
      const latest = positions.get(accountId);
      if (latest && !latest.usesOpeningCash && !detailed.has(accountId)) wealth += BigInt(latest.cashMinor) - account.openingBalanceMinor;
      const history = events.filter(row => row.accountId === accountId);
      const lastOperationOn = history.at(-1)?.on;
      let referenceOn = latest?.referenceOn ?? openingDate;
      const current = portfolioFor(latest ?? { accountId, byCategory: openingDate <= to ? account.openingInvestments ?? {} : {} });
      current.incomplete = !!latest && !completePosition(account, latest);
      if (history.length) {
        const book = initialBook(current, "0");
        projectLots(book, assets, history, asOf, current);
        for (const lot of book.lots) if (lot.quantity !== "0" && lot.valueOn > referenceOn) referenceOn = lot.valueOn;
        for (const item of current.liquidity) item.valueOn ??= latest?.referenceOn ?? openingDate;
      }
      mergePortfolio(portfolio, current);
      details.push({ accountId, name, openingDate, referenceOn, ...(latest && !lastOperationOn && { positionId: latest.id }), ...(lastOperationOn && { lastOperationOn }), portfolio: current, ...serialize(scopes.get(accountId)!) });
    }
    const essential = new Set(settings.essentialCategoryIds);
    let expenses = 0n;
    for (const row of projection) {
      if (row.categoryId && essential.has(row.categoryId) && row.date >= expensesFrom && row.date < expensesBefore) expenses += row.expense;
    }
    const reserved = BigInt(portfolio.reserve.amountMinor);
    const goal = settings.goalMonths
      ? (expenses > 0n ? (expenses * BigInt(settings.goalMonths) + months / 2n) / months : 0n)
      : BigInt(settings.goalMinor ?? 0);
    const knownFinancialWealthMinor = (wealth + reserved + BigInt(portfolio.strategic.amountMinor)).toString();
    return {
      knownFinancialWealthMinor, financialWealthMinor: portfolio.incomplete ? null : knownFinancialWealthMinor,
      reserve: {
        settings, targetMinor: goal ? goal.toString() : null, expensesFrom, expensesBefore,
        progressBasisPoints: goal ? ((reserved * 10000n + goal / 2n) / goal).toString() : null,
        monthlyEssentialMinor: expenses > 0n ? ((expenses + months / 2n) / months).toString() : null,
        coverageHundredths: expenses > 0n ? ((reserved * months * 100n + expenses / 2n) / expenses).toString() : null,
      },
      bankCashMinor: bankCashMinor.toString(), checkingCashMinor: checkingCashMinor.toString(), consolidated: serialize(consolidated), accounts: details, portfolio,
    };
  }

  private economicProjection(data: ReportingData): EconomicProjection {
    const accounts = new Map(data.accounts.map(row => [row.id, row]));
    const entries = groupBy(data.entries, row => row.transactionId);
    const allocations = new Map<UUID, Array<{ categoryId: UUID | null; amountMinor: bigint }>>(groupBy(data.allocations, row => row.transactionId));
    for (const revision of [...data.revisions].sort((a, b) => a.revisionNumber - b.revisionNumber)) if (revision.allocations !== null) allocations.set(revision.transactionId, revision.allocations);
    const result: EconomicProjection = [];
    for (const transaction of data.transactions) {
      if (!["income", "expense", "refund"].includes(transaction.kind) || transaction.isReversed) continue;
      const transactionEntries = entries.get(transaction.id) ?? [];
      const currencies = new Set(transactionEntries.map(entry => accounts.get(entry.accountId)?.currency).filter((value): value is string => Boolean(value)));
      if (currencies.size > 1) fail("CURRENCY_MISMATCH", "Operação possui moedas incompatíveis");
      const currency = [...currencies][0]; if (!currency) continue;
      if (currency !== "BRL") fail("CURRENCY_MISMATCH", "Somente BRL é suportado");
      for (const allocation of allocations.get(transaction.id) ?? []) result.push({ date: transaction.occurredOn, entries: transactionEntries, kind: transaction.kind, paymentMethod: transaction.paymentMethod, currency: "BRL", categoryId: allocation.categoryId, income: transaction.kind === "income" ? allocation.amountMinor : 0n, expense: transaction.kind === "income" ? 0n : -allocation.amountMinor });
    }
    return result;
  }

  private reportTotals(projection: EconomicProjection, from: string, to: string) {
    const grouped = new Map<string, { income: bigint; expense: bigint }>();
    for (const row of projection) if (row.date >= from && row.date <= to) {
      const group = grouped.get(row.currency) ?? { income: 0n, expense: 0n };
      group.income += row.income; group.expense += row.expense; grouped.set(row.currency, group);
    }
    return Object.fromEntries([...grouped].map(([currency, row]) => [currency, { incomeMinor: row.income.toString(), expenseMinor: row.expense.toString(), netMinor: (row.income - row.expense).toString() }]));
  }

  private summaryFromData(data: ReportingData, projection: EconomicProjection, from: string, to: string) {
    const totals = this.reportTotals(projection, from, to);
    const balances = new Map<string, bigint>();
    const accounts = new Map(data.accounts.map(account => [account.id, account]));
    for (const account of data.accounts) if (account.openingDate <= to) balances.set(account.currency, (balances.get(account.currency) ?? 0n) + account.openingBalanceMinor);
    for (const { accountId, occurredOn, amountMinor } of data.movements) {
      const account = accounts.get(accountId);
      if (account && occurredOn >= account.openingDate && occurredOn <= to) balances.set(account.currency, (balances.get(account.currency) ?? 0n) + amountMinor);
    }
    return { from, to, balancesByCurrency: Object.fromEntries([...balances].map(([currency, amount]) => [currency, amount.toString()])), incomeMinorByCurrency: Object.fromEntries(Object.entries(totals).map(([currency, row]) => [currency, row.incomeMinor])), expenseMinorByCurrency: Object.fromEntries(Object.entries(totals).map(([currency, row]) => [currency, row.expenseMinor])) };
  }

  async previewTransaction(input: PreviewTransactionInput): Promise<PreviewTransactionOutput> {
    return this.read(async tx => {
      const amount = (value: string) => asMinor(value);
      this.validateInputDates(input);
      switch (input.operation) {
        case "income": {
          const { account, allocations } = await this.prepareIncome(tx, input);
          return { operation: input.operation, kind: "income", entries: [{ accountId: account.id, amountMinor: input.amountMinor }], allocations: allocations.map(item => ({ categoryId: item.categoryId, amountMinor: item.amountMinor.toString() })) };
        }
        case "expense": {
          const { account, allocations } = await this.prepareExpense(tx, input);
          return { operation: input.operation, kind: "expense", entries: [{ accountId: account.id, amountMinor: (-amount(input.amountMinor)).toString() }], allocations: allocations.map(item => ({ categoryId: item.categoryId, amountMinor: item.amountMinor.toString() })) };
        }
        case "transfer": {
          const { from, to } = await this.prepareTransfer(tx, input);
          return { operation: input.operation, kind: "transfer", entries: [{ accountId: from.id, amountMinor: (-amount(input.amountMinor)).toString() }, { accountId: to.id, amountMinor: input.amountMinor }], allocations: [] };
        }
        case "credit_purchase": {
          const { card, total, allocations, installments } = await this.prepareCreditPurchase(tx, input);
          return { operation: input.operation, kind: "expense", entries: [{ accountId: card.id, amountMinor: (-total).toString() }], allocations: allocations.map(item => ({ categoryId: item.categoryId, amountMinor: item.amountMinor.toString() })), installments };
        }
        case "cashback": {
          const { account } = await this.prepareCashback(tx, input);
          return { operation: input.operation, kind: "income", entries: [{ accountId: account.id, amountMinor: input.amountMinor }], allocations: [{ categoryId: input.categoryId, amountMinor: input.amountMinor }], ...(input.cardStatementId ? { statementId: input.cardStatementId } : {}) };
        }
        case "refund": {
          const { account, allocations, target } = await this.prepareRefund(tx, input);
          const statementId = target?.statement?.id;
          const statementPlan = target?.plan ?? undefined;
          return { operation: input.operation, kind: "refund", entries: [{ accountId: account.id, amountMinor: input.amountMinor }], allocations: allocations.map(item => ({ categoryId: item.categoryId, amountMinor: item.amountMinor.toString() })), ...(statementId ? { statementId } : {}), ...(statementPlan ? { statementPlan } : {}) };
        }
        case "statement_adjustment": {
          const { statement, card, category, amount, planned } = await this.prepareStatementAdjustment(tx, input);
          return { operation: input.operation, kind: "expense", entries: [{ accountId: card.id, amountMinor: (-amount).toString() }], allocations: [{ categoryId: category.id, amountMinor: (-amount).toString() }], ...(statement ? { statementId: statement.id } : { statementPlan: { ...planned!.dates, dueOn: planned!.installments[0]!.dueOn } }) };
        }
        case "statement_payment": {
          const { statement, card, bank, amount: payment, due: remaining } = await this.prepareStatementPayment(tx, input);
          return { operation: input.operation, kind: "transfer", entries: [{ accountId: bank.id, amountMinor: (-payment).toString() }, { accountId: card.id, amountMinor: payment.toString() }], allocations: [], statementId: statement.id, remainingStatementMinor: (remaining - payment).toString() };
        }
      }
    }) as Promise<PreviewTransactionOutput>;
  }

  private async persistIncome(tx: TransactionContext, input: CreateIncomeInput, key: string): Promise<Transaction> {
    const { account, allocations } = await this.prepareIncome(tx, input);
    const transaction = this.transactionFrom(input, "income", null, key, input.paymentMethod ?? null);
    await tx.transactions.save(transaction); await tx.entries.add({ transactionId: transaction.id, accountId: account.id, amountMinor: asMinor(input.amountMinor) });
    await tx.allocations.addMany(allocations.map(a => ({ transactionId: transaction.id, categoryId: a.categoryId, amountMinor: a.amountMinor })));
    return transaction;
  }

  private async persistExpense(tx: TransactionContext, input: CreateExpenseInput, key: string): Promise<Transaction> {
    const { account, allocations } = await this.prepareExpense(tx, input);
    const transaction = this.transactionFrom(input, "expense", null, key, input.paymentMethod);
    await tx.transactions.save(transaction); await tx.entries.add({ transactionId: transaction.id, accountId: account.id, amountMinor: -asMinor(input.amountMinor) });
    await tx.allocations.addMany(allocations.map(a => ({ transactionId: transaction.id, categoryId: a.categoryId, amountMinor: a.amountMinor })));
    return transaction;
  }

  private async persistTransfer(tx: TransactionContext, input: CreateTransferInput, key: string): Promise<Transaction> {
    const { from, to } = await this.prepareTransfer(tx, input);
    const transaction = this.transactionFrom(input, "transfer", null, key, "bank_transfer"), amount = asMinor(input.amountMinor);
    await tx.transactions.save(transaction); await tx.entries.add({ transactionId: transaction.id, accountId: from.id, amountMinor: -amount }); await tx.entries.add({ transactionId: transaction.id, accountId: to.id, amountMinor: amount });
    return transaction;
  }

  private async prepareStatementPayment(tx: TransactionContext, input: PayStatementInput) {
    this.validateInputDates(input);
    const statement = await tx.statements.get(input.statementId); if (!statement) return fail("NOT_FOUND", "Fatura não encontrada");
    if (statement.status === "open") return fail("CONFLICT", "Feche a fatura antes de registrar pagamento");
    const card = await this.requireAccount(tx, statement.cardAccountId), bank = await this.requireAccount(tx, input.fromAccountId);
    if (bank.type === "credit_card" || bank.id === card.id) fail("INVALID_ACCOUNT_TYPE", "Pagamento deve sair de uma conta de caixa/banco");
    if (bank.currency !== card.currency) fail("CURRENCY_MISMATCH", "Pagamento deve usar a moeda da fatura");
    this.assertAfterOpening(bank, input.occurredOn); this.assertAfterOpening(card, input.occurredOn);
    const [items, payments] = await Promise.all([tx.statements.items(statement.id), tx.payments.list(statement.id)]);
    const amount = asMinor(input.amountMinor), due = statementBilled(statement, items) - payments.reduce((sum, payment) => sum + payment.amountMinor, 0n);
    if (amount > due) fail("INSUFFICIENT_STATEMENT_BALANCE", "Pagamento supera o saldo da fatura", { dueMinor: due.toString() });
    return { statement, card, bank, amount, due };
  }

  private async prepareIncome(tx: TransactionContext, input: CreateIncomeInput) {
    this.validateInputDates(input);
    const account = await this.requireAccount(tx, input.accountId); this.ensureAllowedAccount(account, false); this.assertAfterOpening(account, input.occurredOn);
    const allocations = [{ categoryId: input.categoryId, amountMinor: asMinor(input.amountMinor) }]; await this.validateAllocations(tx, allocations, "income");
    return { account, allocations };
  }

  private async prepareExpense(tx: TransactionContext, input: CreateExpenseInput) {
    this.validateInputDates(input);
    const account = await this.requireAccount(tx, input.accountId); this.ensureAllowedAccount(account, false); this.assertAfterOpening(account, input.occurredOn);
    const allocations = input.allocations.map(a => ({ categoryId: a.categoryId, amountMinor: -asMinor(a.amountMinor) }));
    this.assertAllocationSum(allocations, -asMinor(input.amountMinor)); await this.validateAllocations(tx, allocations, "expense");
    return { account, allocations };
  }

  private async prepareTransfer(tx: TransactionContext, input: CreateTransferInput) {
    this.validateInputDates(input);
    const from = await this.requireAccount(tx, input.fromAccountId), to = await this.requireAccount(tx, input.toAccountId);
    if (from.id === to.id || from.currency !== to.currency) fail("CURRENCY_MISMATCH", "Transferência exige contas distintas na mesma moeda");
    this.assertAfterOpening(from, input.occurredOn); this.assertAfterOpening(to, input.occurredOn);
    return { from, to };
  }

  private async prepareStatementAdjustment(tx: TransactionContext, input: CreateStatementAdjustmentInput) {
    this.validateInputDates(input);
    const amount = asMinor(input.amountMinor);
    if (amount <= 0n || amount > 9223372036854775807n || input.confirmsUnrecordedDebt !== true) return fail("VALIDATION_ERROR", "Confirme uma cobrança positiva ainda não registrada na dívida do cartão");
    const statement = input.statementId ? await tx.statements.get(input.statementId) : null;
    if (input.statementId && !statement) return fail("NOT_FOUND", "Fatura não encontrada");
    if (statement && statement.status !== "open") return fail("CONFLICT", "Ajuste exige uma fatura aberta");
    const card = await this.requireAccount(tx, input.cardAccountId);
    if (statement && statement.cardAccountId !== card.id) return fail("VALIDATION_ERROR", "Fatura não pertence ao cartão selecionado");
    if (card.type !== "credit_card") return fail("INVALID_ACCOUNT_TYPE", "Ajuste exige conta de cartão");
    this.assertAfterOpening(card, input.occurredOn);
    const categories = (await tx.categories.list()).filter(category => category.type === "expense" && category.parentId === null && category.name.trim().toLocaleLowerCase("pt-BR") === "ajuste de fatura");
    if (categories.length !== 1 || categories[0]!.isArchived) return fail("CONFLICT", "A categoria Ajuste de fatura deve estar ativa e ser única. Verifique as migrations e o catálogo");
    const planned = statement ? null : await this.prepareCreditPurchase(tx, { ...input, totalAmountMinor: input.amountMinor, installmentCount: 1, allocations: [{ categoryId: categories[0]!.id, amountMinor: input.amountMinor }] });
    return { statement, card, category: categories[0]!, amount, planned };
  }

  private async prepareCashback(tx: TransactionContext, input: CreateCashbackInput) {
    this.validateInputDates(input);
    const account = await this.requireAccount(tx, input.accountId); this.assertAfterOpening(account, input.occurredOn);
    if (account.type === "credit_card" && !input.cardStatementId) return fail("VALIDATION_ERROR", "Cashback no cartão exige fatura de crédito");
    if (input.cardStatementId && account.type !== "credit_card") return fail("INVALID_ACCOUNT_TYPE", "Crédito de fatura exige cartão");
    const allocations = [{ categoryId: input.categoryId, amountMinor: asMinor(input.amountMinor) }]; await this.validateAllocations(tx, allocations, "income");
    let statement: Statement | null = null;
    if (input.cardStatementId) {
      statement = await tx.statements.get(input.cardStatementId);
      if (!statement || statement.cardAccountId !== account.id) return fail("NOT_FOUND", "Fatura não pertence ao cartão");
      if (statement.status !== "open") return fail("CONFLICT", "Cashback precisa ser vinculado a uma fatura aberta");
    }
    return { account, statement };
  }

  private async prepareCreditPurchase(tx: TransactionContext, input: CreateCreditPurchaseInput) {
    this.validateInputDates(input);
    const card = await this.requireAccount(tx, input.cardAccountId); if (card.type !== "credit_card") return fail("INVALID_ACCOUNT_TYPE", "A compra exige conta de cartão");
    this.assertAfterOpening(card, input.occurredOn);
    const settings = await tx.cards.getSettings(card.id); if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada");
    const total = asMinor(input.totalAmountMinor), allocations = input.allocations.map(item => ({ categoryId: item.categoryId, amountMinor: -asMinor(item.amountMinor) }));
    this.assertAllocationSum(allocations, -total); await this.validateAllocations(tx, allocations, "expense");
    const dates = this.purchaseStatements(input.occurredOn, input.postedOn ?? input.occurredOn, settings.closingDay);
    const installments = await Promise.all(splitInstallments(total, input.installmentCount).map(async (value, index) => {
      const closingOn = addMonths(dates.closingOn, index, settings.closingDay);
      const existing = await tx.statements.findByClosingDate(card.id, closingOn);
      return { number: index + 1, amountMinor: value.toString(), closingOn, dueOn: existing?.dueOn ?? dueDate(closingOn, settings.closingDay, settings.dueDay) };
    }));
    for (const installment of installments) {
      const existing = await tx.statements.findByClosingDate(card.id, installment.closingOn);
      if (existing && existing.status !== "open") return fail("CONFLICT", "Não é possível alterar uma fatura fechada");
      if (existing) continue;
      const cycleStart = addMonths(installment.closingOn, -1, settings.closingDay);
      await this.assertNoStatementOverlap(tx, card.id, cycleStart, installment.closingOn);
    }
    return { card, settings, total, allocations, dates, installments };
  }

  private async prepareRefund(tx: TransactionContext, input: CreateRefundInput) {
    this.validateInputDates(input);
    const original = await tx.transactions.get(input.originalTransactionId); if (!original || original.kind !== "expense") return fail("INVALID_REFUND", "Estorno exige despesa original");
    const related = await tx.transactions.listRelated(original.id);
    if (related.some(item => item.kind === "adjustment")) return fail("INVALID_REFUND", "Despesa revertida não pode receber novo estorno");
    const originalEntry = (await tx.entries.listByTransaction(original.id)).find(entry => entry.accountId === input.accountId);
    if (!originalEntry || originalEntry.amountMinor >= 0n) return fail("INVALID_REFUND", "Conta não corresponde à despesa original");
    const account = await this.requireAccount(tx, input.accountId); this.assertAfterOpening(account, input.occurredOn);
    let refunded = 0n;
    for (const refund of related) if (refund.kind === "refund") {
      for (const entry of await tx.entries.listByTransaction(refund.id)) if (entry.accountId === input.accountId) refunded += entry.amountMinor;
    }
    const amount = asMinor(input.amountMinor); if (amount + refunded > -originalEntry.amountMinor) fail("INVALID_REFUND", "Estorno excede o valor restante da compra");
    const originalAllocations = await tx.allocations.listByTransaction(original.id);
    const refundAllocations = await this.refundAllocations(tx, original.id, originalAllocations, amount);
    const target = account.type === "credit_card" ? await this.refundStatementTarget(tx, account, input.occurredOn, input.postedOn ?? input.occurredOn) : null;
    return { original, account, amount, allocations: refundAllocations, target };
  }

  private async balanceAt(tx: TransactionContext, account: Account, through?: string): Promise<Minor> {
    if (through && through < account.openingDate) return 0n;
    return account.openingBalanceMinor + await tx.accounts.balance(account.id, through);
  }

  private async requireAccount(tx: TransactionContext, accountId: UUID): Promise<Account> { const account = await tx.accounts.get(accountId); if (!account || account.isArchived) return fail("NOT_FOUND", "Conta não encontrada ou arquivada"); return account; }
  private assertAfterOpening(account: Account, date: string) { if (date < account.openingDate) fail("VALIDATION_ERROR", "Operação anterior à data de abertura da conta", { openingDate: account.openingDate }); }
  private ensureAllowedAccount(account: Account, allowCard: boolean) { if (!allowCard && account.type === "credit_card") fail("INVALID_ACCOUNT_TYPE", "Use o fluxo de compra/crédito para este cartão"); }
  private async validateAllocations(tx: TransactionContext, values: Array<{ categoryId: UUID | null; amountMinor: Minor }>, type: "income" | "expense") {
    for (const allocation of values) if (allocation.categoryId) { const category = await tx.categories.get(allocation.categoryId); if (!category || category.isArchived) return fail("INVALID_CATEGORY", "Categoria não encontrada ou arquivada"); if (category.type !== type) return fail("INVALID_CATEGORY", "Tipo da categoria incompatível"); }
  }
  private assertAllocationSum(allocations: Array<{ amountMinor: Minor }>, total: Minor) { if (allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0n) !== total) fail("VALIDATION_ERROR", "Alocações devem somar o total da operação"); }
  private validateInputDates(input: { occurredOn: string; postedOn?: string | null }) { if (input.postedOn && input.postedOn < input.occurredOn) fail("VALIDATION_ERROR", "Data de postagem anterior à data econômica"); }
  private transactionFrom(input: { occurredOn: string; postedOn?: string | null; description: string; counterpartyName?: string | null; notes?: string | null; source?: string; reviewStatus?: string }, kind: string, relatedTransactionId: UUID | null, idempotencyKey: string | null, paymentMethod: string | null): Transaction {
    this.validateInputDates(input);
    return { id: id(), kind, occurredOn: input.occurredOn, postedOn: input.postedOn ?? null, description: input.description, counterpartyName: input.counterpartyName ?? null, notes: input.notes ?? null, reviewStatus: input.reviewStatus === "needs_review" ? "needs_review" : "confirmed", paymentMethod, relatedTransactionId, idempotencyKey, source: input.source ?? "manual" };
  }
  private purchaseStatements(occurredOn: string, postedOn: string, closingDay: number) {
    const [year, month, day] = (postedOn || occurredOn).split("-").map(Number);
    let closingOn = addMonths(`${year}-${String(month).padStart(2, "0")}-01`, 0, closingDay);
    if (day >= Math.min(closingDay, new Date(Date.UTC(year, month, 0)).getUTCDate())) closingOn = addMonths(closingOn, 1, closingDay);
    const cycleStartOn = addMonths(closingOn, -1, closingDay);
    return { closingOn, cycleStartOn };
  }
  private async ensureStatement(tx: TransactionContext, cardAccountId: UUID, closingOn: string, cycleStartOn: string, closingDay: number, dueDay: number, offset: number): Promise<Statement> {
    const close = addMonths(closingOn, offset, closingDay), existing = await tx.statements.findByClosingDate(cardAccountId, close);
    if (existing) { if (existing.status !== "open") return fail("CONFLICT", "Não é possível alterar uma fatura fechada"); return existing; }
    const start = addMonths(cycleStartOn, offset, closingDay);
    await this.assertNoStatementOverlap(tx, cardAccountId, start, close);
    const statement: Statement = { id: id(), cardAccountId, cycleStartOn: start, closingOn: close, dueOn: dueDate(close, closingDay, dueDay), status: "open" };
    await tx.statements.save(statement); return statement;
  }

  private async refundStatementTarget(tx: TransactionContext, account: Account, occurredOn: string, postedOn: string): Promise<RefundStatementTarget> {
    const settings = await tx.cards.getSettings(account.id);
    if (!settings) return fail("NOT_FOUND", "Configuração do cartão não encontrada");
    const statementDate = postedOn || occurredOn;
    const openStatement = (await tx.statements.list(account.id))
      .filter(statement => statement.status === "open" && statement.closingOn > statementDate)
      .sort((a, b) => a.closingOn.localeCompare(b.closingOn))[0];
    if (openStatement) return { statement: openStatement, plan: null };
    const cycle = this.purchaseStatements(statementDate, statementDate, settings.closingDay);
    const existing = await tx.statements.findByClosingDate(account.id, cycle.closingOn);
    if (existing) {
      if (existing.status !== "open") return fail("CONFLICT", "Não é possível creditar fatura fechada");
      return { statement: existing, plan: null };
    }
    await this.assertNoStatementOverlap(tx, account.id, cycle.cycleStartOn, cycle.closingOn);
    return { statement: null, plan: { ...cycle, dueOn: dueDate(cycle.closingOn, settings.closingDay, settings.dueDay) } };
  }

  private async assertNoStatementOverlap(tx: TransactionContext, cardAccountId: UUID, cycleStartOn: string, closingOn: string) {
    for (const statement of await tx.statements.list(cardAccountId)) {
      if (cycleStartOn < statement.closingOn && closingOn > statement.cycleStartOn) fail("CONFLICT", "Ciclo da fatura se sobrepõe a um ciclo existente", { statementId: statement.id });
    }
  }

  private async refundAllocations(tx: TransactionContext, originalId: UUID, original: Array<{ categoryId: UUID | null; amountMinor: Minor }>, amount: bigint) {
    const revisions = await tx.revisions.listByTransaction(originalId);
    original = [...revisions].reverse().find(revision => revision.allocations !== null)?.allocations ?? original;
    if (!original.length) return [{ categoryId: null, amountMinor: amount }];
    const prior = (await tx.transactions.listRelated(originalId)).filter(item => item.kind === "refund");
    const originalByCategory = new Map<UUID | null, bigint>();
    for (const allocation of original) originalByCategory.set(allocation.categoryId, (originalByCategory.get(allocation.categoryId) ?? 0n) - allocation.amountMinor);
    const refundedByCategory = new Map<UUID | null, bigint>();
    for (const transaction of prior) for (const allocation of await tx.allocations.listByTransaction(transaction.id)) refundedByCategory.set(allocation.categoryId, (refundedByCategory.get(allocation.categoryId) ?? 0n) + allocation.amountMinor);
    const capacities = [...originalByCategory].map(([categoryId, originalMinor]) => ({ categoryId, remaining: originalMinor - (refundedByCategory.get(categoryId) ?? 0n) })).filter(item => item.remaining > 0n);
    const total = capacities.reduce((sum, item) => sum + item.remaining, 0n);
    if (amount > total) return fail("INVALID_REFUND", "Estorno excede o valor restante das categorias");
    const result = capacities.map(item => ({ categoryId: item.categoryId, amountMinor: amount * item.remaining / total }));
    let remainder = amount - result.reduce((sum, item) => sum + item.amountMinor, 0n);
    for (let i = 0; remainder > 0n; i = (i + 1) % result.length) {
      const item = result[i]!, capacity = capacities[i]!.remaining;
      if (item.amountMinor < capacity) { item.amountMinor++; remainder--; }
    }
    return result.filter(item => item.amountMinor > 0n);
  }
}

export function groupByCurrency<T extends { currency: string }>(rows: T[]): Map<string, T[]> { return splitByCurrency(rows); }

export { isSettledPluggyMovement, localKindsForPluggy, suggestPluggyReconciliations, type LocalPluggyTransaction, type PluggyReconciliationInput } from "./pluggy-reconciliation.js";
export { maskPersonalDocuments, pairReplacedPluggyMovements, type PluggyIdentity } from "./pluggy-identity.js";
export { summarizePluggyOverview } from "./pluggy-overview.js";
