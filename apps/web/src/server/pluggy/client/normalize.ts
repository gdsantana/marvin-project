import { dateSchema, idSchema, minorAmountSchema, type PluggySnapshotTransaction, type PluggyUnreadableMovement } from "@finance/contracts";
import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const providerDate = z.union([dateSchema, timestamp]);
// Optional metadata varies by bank, so an unexpected value is dropped instead of losing the movement.
const nullableText = z.string().trim().max(500).nullish().catch(null);
const nullableDate = providerDate.nullish().catch(null);
const decimalAmount = z.string().max(64);
const reauthorization = new Set(["USER_AUTHORIZATION_EXPIRED", "USER_AUTHORIZATION_REVOKED", "USER_AUTHORIZATION_NOT_GRANTED"]);
const timezone = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

export const itemSchema = z.object({
  id: idSchema,
  connector: z.object({ isSandbox: z.boolean().nullish() }).nullish(),
  status: z.string(),
  executionStatus: z.string().nullish(),
  lastUpdatedAt: timestamp.nullish(),
  consentExpiresAt: timestamp.nullish(),
  hasResourcesPendingAuthorization: z.boolean().nullish(),
});

export const accountsPageSchema = z.object({
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  results: z.array(z.object({
    id: idSchema,
    itemId: idSchema,
    type: z.string(),
    name: z.string().trim().nullish(),
    currencyCode: z.string(),
    balance: decimalAmount.nullish(),
    updatedAt: timestamp.nullish(),
  })).max(500),
});

/** Only the scope is required here. Each row is validated on its own, so one odd movement never hides the rest of the account. */
const transactionRowSchema = z.looseObject({ id: idSchema, accountId: idSchema });

export const transactionSchema = z.object({
  id: idSchema,
  accountId: idSchema,
  date: providerDate,
  createdAt: timestamp,
  updatedAt: timestamp,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amount: decimalAmount,
  amountInAccountCurrency: decimalAmount.nullish(),
  type: z.enum(["DEBIT", "CREDIT"]),
  status: z.string().nullish(),
  description: z.string().nullish().transform(value => value?.trim().slice(0, 500) || "Movimento sem descrição"),
  category: nullableText,
  categoryId: z.string().max(64).nullish().catch(null),
  operationType: nullableText,
  providerId: nullableText,
  merchant: z.object({ name: nullableText }).nullish().catch(null),
  paymentData: z.object({ paymentMethod: nullableText }).nullish().catch(null),
  creditCardMetadata: z.object({
    installmentNumber: z.number().int().nonnegative().nullish(),
    totalInstallments: z.number().int().nonnegative().nullish(),
    paymentType: nullableText,
    purchaseDate: nullableDate,
    transactionDateTime: timestamp.nullish().catch(null),
    billId: nullableText,
    billPostDate: nullableDate,
  }).nullish(),
});

export const transactionsPageSchema = z.object({
  next: z.string().min(1).max(24000).nullable(),
  results: z.array(transactionRowSchema).max(500),
});

export type PluggyItem = {
  id: string;
  status: "active" | "attention" | "expired" | "unavailable";
  lastCollectedAt: string | null;
  consentExpiresAt: string | null;
  partial: boolean;
  isSandbox?: boolean;
};

export type PluggyAccount = {
  externalAccountId: string;
  name: string;
  type: "bank" | "credit_card";
  currency: "BRL";
  balanceMinor: string | null;
  collectedAt: string | null;
};

export type PluggyTransaction = PluggySnapshotTransaction & {
  externalAccountId: string;
  providerId: string | null;
  createdAt: string;
  updatedAt: string;
  category: string | null;
  categoryId?: string | null;
  merchantName: string | null;
  paymentMethod: string | null;
  billId: string | null;
  billPostedOn?: string | null;
};

function iso(value: string): string {
  return new Date(value).toISOString();
}

export function civilDate(value: string): string {
  if (value.length === 10 || /T00:00:00(?:\.0+)?Z$/.test(value)) return value.slice(0, 10);
  return zonedDate(value);
}

function zonedDate(value: string): string {
  const parts = Object.fromEntries(timezone.formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Rounds half away from zero only for converted foreign amounts. Any other sub-cent value is refused. */
function cents(value: string, round = false): bigint {
  const decimal = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!decimal) throw new Error();
  const [, sign, units, fraction = "", exponent = "0"] = decimal;
  const amount = BigInt(units + fraction);
  if (amount === 0n) return 0n;
  const scale = Number(exponent) - fraction.length + 2;
  if (Math.abs(scale) > 64) throw new Error();
  const power = 10n ** BigInt(Math.abs(scale));
  if (scale < 0 && amount % power !== 0n && !round) throw new Error();
  const magnitude = scale < 0 ? (amount + (round ? power / 2n : 0n)) / power : amount * power;
  return sign === "-" ? -magnitude : magnitude;
}

function balance(value: string | null | undefined, isCard: boolean): string | null {
  if (value == null) return null;
  const amountMinor = cents(value);
  return minorAmountSchema.parse(String(isCard ? -amountMinor : amountMinor));
}

export function normalizeItem(item: z.infer<typeof itemSchema>, now: number): PluggyItem {
  const consentExpiresAt = item.consentExpiresAt ? iso(item.consentExpiresAt) : null;
  const expired = reauthorization.has(item.executionStatus ?? "") || (consentExpiresAt !== null && Date.parse(consentExpiresAt) <= now);
  const partial = item.hasResourcesPendingAuthorization === true || item.executionStatus === "PARTIAL_SUCCESS";
  const unavailable = item.status === "LOGIN_ERROR" || item.status !== "UPDATED" && !item.lastUpdatedAt;
  const status = expired ? "expired" : unavailable ? "unavailable" : item.status === "UPDATED" && item.executionStatus === "SUCCESS" && !partial ? "active" : "attention";
  return {
    id: item.id,
    status,
    partial,
    isSandbox: item.connector?.isSandbox === true,
    consentExpiresAt,
    lastCollectedAt: item.lastUpdatedAt ? iso(item.lastUpdatedAt) : null,
  };
}

/** Marvin only keeps BRL bank accounts and cards. Other accounts of the same connection are left out. */
export function normalizeAccount(account: z.infer<typeof accountsPageSchema>["results"][number]): PluggyAccount | null {
  if (account.currencyCode !== "BRL" || (account.type !== "BANK" && account.type !== "CREDIT")) return null;
  let balanceMinor: string | null = null;
  // An unreadable balance must not hide the account or the others of the connection.
  try { balanceMinor = balance(account.balance, account.type === "CREDIT"); } catch { /* reported as unavailable */ }
  return {
    externalAccountId: account.id,
    name: account.name?.slice(0, 200) || (account.type === "BANK" ? "Conta" : "Cartão"),
    type: account.type === "BANK" ? "bank" : "credit_card",
    currency: "BRL",
    balanceMinor,
    collectedAt: account.updatedAt ? iso(account.updatedAt) : null,
  };
}

type RawTransaction = z.infer<typeof transactionSchema>;

/** What can still be told about a movement that failed validation. */
export function unreadableMovement(row: { id: string; date?: unknown; description?: unknown }): PluggyUnreadableMovement {
  const date = providerDate.safeParse(row.date), description = nullableText.parse(row.description);
  return { id: row.id, bookedOn: date.success ? civilDate(date.data) : null, description: description || null };
}

function movementKind(tx: RawTransaction, isCard: boolean): PluggyTransaction["kind"] {
  const operation = tx.operationType;
  if ((operation === "PAGAMENTO_FATURA" || (isCard && operation === "PAGAMENTO")) && tx.type === (isCard ? "CREDIT" : "DEBIT")) return "statement_payment";
  if (operation === "ESTORNO" && tx.type === "CREDIT") return "refund";
  if (isCard) {
    const card = tx.creditCardMetadata;
    if (tx.type !== "DEBIT") return "unknown";
    if (card?.paymentType === "INSTALLMENT" || (card?.totalInstallments ?? 0) > 1 || (card?.installmentNumber ?? 0) > 1) return "installment";
    if (!operation || operation === "OUTROS" || card?.paymentType === "SINGLE") return "credit_purchase";
    return "unknown";
  }
  if (tx.status !== "POSTED") return "unknown";
  if (tx.type === "CREDIT" && (operation === "FOLHA_PAGAMENTO" || operation === "PORTABILIDADE_SALARIO")) return "income";
  if (tx.type === "DEBIT" && (operation === "CARTAO" || operation === "PACOTE_TARIFA_SERVICOS" || operation === "TARIFA_SERVICOS_AVULSOS")) return "expense";
  return "unknown";
}

function movementStatus(tx: RawTransaction, isCard: boolean, today: string): PluggyTransaction["status"] {
  if (tx.status === "POSTED") return "posted";
  if (tx.status !== "PENDING") return "unknown";
  // On a card PENDING means the bill is not due yet. Only movements dated in the future have not happened.
  return isCard && civilDate(tx.date) <= today ? "open_bill" : "pending";
}

export function normalizeTransaction(tx: RawTransaction, account: PluggyAccount, now: number): PluggyTransaction {
  const foreign = tx.currencyCode !== "BRL";
  const rawAmount = foreign ? tx.amountInAccountCurrency : tx.amount;
  if (rawAmount == null) throw new Error();
  const isCard = account.type === "credit_card";
  const amount = cents(rawAmount, foreign) * (isCard ? -1n : 1n);
  if ((tx.type === "DEBIT" && amount > 0n) || (tx.type === "CREDIT" && amount < 0n)) throw new Error();
  const card = isCard ? tx.creditCardMetadata : null;
  const kind = movementKind(tx, isCard);
  const occurredAt = card?.transactionDateTime ? iso(card.transactionDateTime) : null;
  // Later installments are dated by their bill. Any other card movement is dated by the purchase itself.
  const purchasedOn = card?.purchaseDate ? civilDate(card.purchaseDate) : isCard && kind !== "installment" ? civilDate(tx.date) : null;
  return {
    id: tx.id,
    externalAccountId: tx.accountId,
    createdAt: iso(tx.createdAt),
    updatedAt: iso(tx.updatedAt),
    providerId: tx.providerId || null,
    category: tx.category || null,
    categoryId: tx.categoryId || null,
    merchantName: tx.merchant?.name || null,
    paymentMethod: tx.paymentData?.paymentMethod || null,
    billId: card?.billId || null,
    billPostedOn: card?.billPostDate ? civilDate(card.billPostDate) : null,
    // Same date the API filters by, so a movement never falls outside the period that returned it.
    bookedOn: civilDate(tx.date),
    occurredOn: occurredAt ? zonedDate(occurredAt) : purchasedOn,
    occurredAt,
    description: tx.description,
    amountMinor: minorAmountSchema.parse(String(amount)),
    kind,
    status: movementStatus(tx, isCard, zonedDate(new Date(now).toISOString())),
  };
}
