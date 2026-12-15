import { dateSchema, idSchema, minorAmountSchema, type PluggySnapshotTransaction } from "@finance/contracts";
import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const providerDate = z.union([dateSchema, timestamp]);
const nullableText = z.string().trim().max(500).nullish();
const decimalAmount = z.string().max(64);
const timezone = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

export const itemSchema = z.object({
  id: idSchema,
  connector: z.object({ id: z.number().int(), isSandbox: z.boolean().nullish() }),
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
    type: z.enum(["BANK", "CREDIT"]),
    name: z.string().trim().min(1).max(200),
    currencyCode: z.literal("BRL"),
    balance: decimalAmount.nullish(),
    updatedAt: timestamp.nullish(),
  })).max(500),
});

const transactionSchema = z.object({
  id: idSchema,
  accountId: idSchema,
  date: providerDate,
  createdAt: timestamp,
  updatedAt: timestamp,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  amount: decimalAmount,
  amountInAccountCurrency: decimalAmount.nullish(),
  type: z.enum(["DEBIT", "CREDIT"]),
  status: z.string(),
  description: z.string().trim().min(1).max(500),
  category: nullableText,
  categoryId: z.string().max(64).nullish(),
  operationType: nullableText,
  providerId: nullableText,
  merchant: z.object({ name: nullableText }).nullish(),
  paymentData: z.object({ paymentMethod: nullableText }).nullish(),
  creditCardMetadata: z.object({
    installmentNumber: z.number().int().nonnegative().nullish(),
    totalInstallments: z.number().int().nonnegative().nullish(),
    paymentType: nullableText,
    purchaseDate: providerDate.nullish(),
    transactionDateTime: timestamp.nullish(),
    billPostDate: dateSchema.nullish(),
    billId: nullableText,
  }).nullish(),
});

export const transactionsPageSchema = z.object({
  next: z.string().min(1).max(24000).nullable(),
  results: z.array(transactionSchema).max(500),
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

function cents(value: string): bigint {
  const decimal = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!decimal) throw new Error();
  const [, sign, units, fraction = "", exponent = "0"] = decimal;
  const amount = BigInt(units + fraction);
  if (amount === 0n) return 0n;
  const scale = Number(exponent) - fraction.length + 2;
  if (Math.abs(scale) > 64) throw new Error();
  const power = 10n ** BigInt(Math.abs(scale));
  if (scale < 0 && amount % power !== 0n) throw new Error();
  return (sign === "-" ? -amount : amount) * (scale < 0 ? 1n : power) / (scale < 0 ? power : 1n);
}

function balance(value: string | null | undefined, isCard: boolean): string | null {
  if (value == null) return null;
  const amountMinor = cents(value);
  return minorAmountSchema.parse(String(isCard ? -amountMinor : amountMinor));
}

export function normalizeItem(item: z.infer<typeof itemSchema>, now: number): PluggyItem {
  const consentExpiresAt = item.consentExpiresAt ? iso(item.consentExpiresAt) : null;
  const expired = item.executionStatus === "USER_AUTHORIZATION_EXPIRED" || (consentExpiresAt !== null && Date.parse(consentExpiresAt) <= now);
  const partial = item.hasResourcesPendingAuthorization === true || item.executionStatus === "PARTIAL_SUCCESS";
  const unavailable = item.status === "LOGIN_ERROR" || item.status === "OUTDATED" && !item.lastUpdatedAt;
  const status = expired ? "expired" : unavailable ? "unavailable" : item.status === "UPDATED" && item.executionStatus === "SUCCESS" && !partial ? "active" : "attention";
  return {
    id: item.id,
    status,
    partial,
    isSandbox: item.connector.isSandbox === true,
    consentExpiresAt,
    lastCollectedAt: item.lastUpdatedAt ? iso(item.lastUpdatedAt) : null,
  };
}

export function normalizeAccount(account: z.infer<typeof accountsPageSchema>["results"][number]): PluggyAccount {
  return {
    externalAccountId: account.id,
    name: account.name,
    type: account.type === "BANK" ? "bank" : "credit_card",
    currency: "BRL",
    balanceMinor: balance(account.balance, account.type === "CREDIT"),
    collectedAt: account.updatedAt ? iso(account.updatedAt) : null,
  };
}

type RawTransaction = z.infer<typeof transactionSchema>;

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
  if (operation === "TRANSFERENCIA_MESMA_INSTITUICAO") return "transfer";
  if (tx.status !== "POSTED") return "unknown";
  if (tx.type === "CREDIT" && (operation === "FOLHA_PAGAMENTO" || operation === "PORTABILIDADE_SALARIO")) return "income";
  if (tx.type === "DEBIT" && (operation === "CARTAO" || operation === "PACOTE_TARIFA_SERVIÇOS" || operation === "TARIFA_SERVIÇOS_AVULSOS")) return "expense";
  return "unknown";
}

export function normalizeTransaction(tx: RawTransaction, account: PluggyAccount): PluggyTransaction {
  const rawAmount = tx.currencyCode === "BRL" ? tx.amount : tx.amountInAccountCurrency;
  if (rawAmount == null) throw new Error();
  const isCard = account.type === "credit_card";
  const amount = cents(rawAmount) * (isCard ? -1n : 1n);
  if ((tx.type === "DEBIT" && amount > 0n) || (tx.type === "CREDIT" && amount < 0n)) throw new Error();
  const card = isCard ? tx.creditCardMetadata : null;
  const occurredAt = card?.transactionDateTime ? iso(card.transactionDateTime) : null;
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
    bookedOn: card?.billPostDate ?? civilDate(tx.date),
    occurredOn: occurredAt ? zonedDate(occurredAt) : card?.purchaseDate ? civilDate(card.purchaseDate) : null,
    occurredAt,
    description: tx.description,
    amountMinor: minorAmountSchema.parse(String(amount)),
    kind: movementKind(tx, isCard),
    status: tx.status === "POSTED" ? "posted" : tx.status === "PENDING" ? "pending" : "unknown",
  };
}
