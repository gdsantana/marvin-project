import { createHmac, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { idSchema, pluggyRangeSchema, pluggySettingsInputSchema, type PluggyUnreadableMovement } from "@finance/contracts";
import { z } from "zod";
import {
  accountsPageSchema, civilDate, itemSchema, normalizeAccount, normalizeItem, normalizeTransaction, transactionSchema, transactionsPageSchema, unreadableMovement,
  type PluggyAccount, type PluggyItem, type PluggyTransaction,
} from "./normalize";

export type { PluggyAccount, PluggyItem, PluggyTransaction } from "./normalize";

const base = "https://api.pluggy.ai";
const transactionsPath = "/v2/transactions";
const tokenTtlMs = 115 * 60_000;
const maxPages = 30;
const maxResponseBytes = 4 * 1024 * 1024;
const requestTimeoutMs = 7_500;
const collectionTimeoutMs = 30_000;
const maxRetryAfterMs = 2_000;
const retryDelayMs = 250;
const maxCachedTokens = 16;
const tokenSalt = randomBytes(32);
const credentialsSchema = pluggySettingsInputSchema.pick({ clientId: true, clientSecret: true });
const authSchema = z.object({ apiKey: z.string().regex(/^[!-~]+$/).max(8192) });
const filterSchema = z.union([
  pluggyRangeSchema,
  z.object({ createdAtFrom: z.iso.datetime({ offset: true }) }).strict(),
  z.object({ ids: z.array(idSchema).min(1).max(500) }).strict(),
]);

export type PluggyCredentials = z.infer<typeof credentialsSchema>;
export type PluggyTransactionFilter = z.infer<typeof filterSchema>;
/** `rejected` are movements the provider returned and Marvin could not interpret. They still exist at the bank. */
export type PluggyTransactionList = { transactions: PluggyTransaction[]; rejected: PluggyUnreadableMovement[] };
type ErrorCode = "invalid_request" | "invalid_response" | "unauthorized" | "forbidden" | "not_found"
  | "unsupported_connector" | "unverified_connector" | "rate_limited" | "unavailable" | "cancelled" | "limit_exceeded";

const messages: Record<ErrorCode, string> = {
  invalid_request: "Parâmetros de consulta Pluggy inválidos.",
  invalid_response: "Resposta da Pluggy fora do formato esperado.",
  unauthorized: "Client ID ou Client Secret inválido ou expirado. Gere outro segredo no Pluggy Passport.",
  forbidden: "A Pluggy não autorizou esta consulta. Confira se a conexão está disponível na API no Pluggy Passport.",
  not_found: "A conexão não foi encontrada nesta aplicação. Confira o Item ID no Pluggy Passport.",
  unsupported_connector: "Conexões Sandbox só funcionam no ambiente de desenvolvimento.",
  unverified_connector: "A Pluggy não confirmou que esta conexão é de um banco real.",
  rate_limited: "A Pluggy limitou as consultas. Aguarde e tente novamente.",
  unavailable: "A Pluggy está indisponível. Tente novamente.",
  cancelled: "A consulta à Pluggy foi interrompida.",
  limit_exceeded: "A consulta excedeu o limite de dados da integração Pluggy.",
};

export class PluggyClientError extends Error {
  constructor(readonly code: ErrorCode, readonly status?: number, readonly retryAfterMs?: number) {
    super(messages[code]);
    this.name = "PluggyClientError";
  }
}

/** Connection status shown when its data could not be read. */
export function pluggyErrorStatus(error: unknown) {
  if (!(error instanceof PluggyClientError)) return "unavailable";
  if (error.code === "unauthorized") return "unauthorized";
  return error.code === "unverified_connector" || error.code === "unsupported_connector" ? "unverified" : "unavailable";
}

function validate<T>(schema: z.ZodType<T>, value: unknown, code: ErrorCode = "invalid_response"): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new PluggyClientError(code);
  return parsed.data;
}

function normalize<T>(callback: () => T): T {
  try {
    return callback();
  } catch {
    throw new PluggyClientError("invalid_response");
  }
}

function retryAfter(header: string | null, now: number): number | undefined {
  if (!header) return;
  const wait = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(wait) ? Math.max(0, wait) : undefined;
}

function rejectIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new PluggyClientError("cancelled");
}

function operationSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(collectionTimeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body || Number(response.headers.get("content-length")) > maxResponseBytes) {
    await response.body?.cancel().catch(() => {});
    throw new PluggyClientError("limit_exceeded");
  }
  const reader = response.body.getReader();
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxResponseBytes) throw new PluggyClientError("limit_exceeded");
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join(""), (key: string, value: unknown, context?: { source?: string }) => {
      if (typeof value === "number" && (key === "amount" || key === "amountInAccountCurrency" || key === "balance")) {
        if (!context?.source) throw new Error();
        return context.source;
      }
      return value;
    });
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof PluggyClientError) throw error;
    throw new PluggyClientError("invalid_response");
  } finally {
    reader.releaseLock();
  }
}

function cursorFrom(next: string, query: URLSearchParams): string {
  const failure = new PluggyClientError("invalid_response");
  if (!next.startsWith("?") || next.includes("#")) throw failure;
  const received = new URLSearchParams(next);
  const cursor = received.get("after");
  // The other filters may come back in another format. They are ignored: every page is requested with ours.
  if (!cursor || received.get("accountId") !== query.get("accountId")) throw failure;
  return cursor;
}

type TokenEntry = { promise: Promise<string>; expiresAt: number };

export class PluggyClient {
  private readonly tokens = new Map<string, TokenEntry>();

  constructor(
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly env: Readonly<Record<string, string | undefined>> = process.env,
  ) {}

  async validateCredentials(credentials: PluggyCredentials, signal?: AbortSignal): Promise<void> {
    const key = this.credentialsKey(credentials);
    const token = await this.authenticate(credentials, signal);
    this.rememberToken(key, { promise: Promise.resolve(token), expiresAt: this.now() + tokenTtlMs });
  }

  invalidateCredentials(credentials: PluggyCredentials): void {
    this.tokens.delete(this.credentialsKey(credentials));
  }

  async getItem(credentials: PluggyCredentials, itemId: string, signal?: AbortSignal): Promise<PluggyItem> {
    const id = validate(idSchema, itemId, "invalid_request");
    const result = validate(itemSchema, await this.get(credentials, `/items/${id}`, signal));
    if (result.id !== id) throw new PluggyClientError("invalid_response");
    const sandboxAllowed = this.env.NODE_ENV === "development" && this.env.PLUGGY_ALLOW_SANDBOX === "true";
    // Passport shares the bank connection itself. The credential already limits which items can be read.
    if (!sandboxAllowed && result.connector?.isSandbox !== false) {
      throw new PluggyClientError(result.connector?.isSandbox ? "unsupported_connector" : "unverified_connector");
    }
    return normalizeItem(result, this.now());
  }

  async listAccounts(credentials: PluggyCredentials, itemId: string, signal?: AbortSignal): Promise<PluggyAccount[]> {
    const id = validate(idSchema, itemId, "invalid_request");
    const result = new Map<string, PluggyAccount | null>();
    const boundedSignal = operationSignal(signal);
    for (let page = 1; page <= maxPages; page++) {
      const query = new URLSearchParams({ itemId: id, page: String(page) });
      const body = validate(accountsPageSchema, await this.get(credentials, `/accounts?${query}`, boundedSignal));
      if (body.page !== page || (body.totalPages < page && !(body.totalPages === 0 && page === 1 && body.results.length === 0))) {
        throw new PluggyClientError("invalid_response");
      }
      if (body.totalPages > maxPages) throw new PluggyClientError("limit_exceeded");
      for (const account of body.results) {
        if (account.itemId !== id || result.has(account.id)) throw new PluggyClientError("invalid_response");
        result.set(account.id, normalize(() => normalizeAccount(account)));
      }
      if (page >= body.totalPages) return [...result.values()].filter(account => account !== null);
    }
    throw new PluggyClientError("limit_exceeded");
  }

  async listTransactions(credentials: PluggyCredentials, account: PluggyAccount, filter: PluggyTransactionFilter, signal?: AbortSignal): Promise<PluggyTransactionList> {
    const id = validate(idSchema, account.externalAccountId, "invalid_request");
    const scope = validate(filterSchema, filter, "invalid_request");
    if (account.currency !== "BRL" || !["bank", "credit_card"].includes(account.type)) throw new PluggyClientError("invalid_request");
    const boundedSignal = operationSignal(signal);
    const query = new URLSearchParams({ accountId: id });
    if ("from" in scope) {
      query.set("dateFrom", scope.from);
      // The API compares UTC instants. One extra day keeps movements made at night in São Paulo.
      query.set("dateTo", new Date(Date.parse(scope.to) + 86_400_000).toISOString().slice(0, 10));
    } else if ("createdAtFrom" in scope) {
      query.set("createdAtFrom", scope.createdAtFrom);
    } else {
      query.set("ids", scope.ids.join(","));
    }
    const requestedIds = "ids" in scope ? new Set(scope.ids) : null;
    const seenCursors = new Set<string>();
    const result = new Map<string, PluggyTransaction>();
    const rejected = new Map<string, PluggyUnreadableMovement>();
    const pageQuery = new URLSearchParams(query);
    for (let page = 0; page < maxPages; page++) {
      const body = validate(transactionsPageSchema, await this.get(credentials, `${transactionsPath}?${pageQuery}`, boundedSignal));
      for (const row of body.results) {
        if (row.accountId !== id || requestedIds && !requestedIds.has(row.id)) throw new PluggyClientError("invalid_response");
        const parsed = transactionSchema.safeParse(row);
        try {
          if (!parsed.success) throw new Error();
          const date = civilDate(parsed.data.date);
          if ("from" in scope && (date < scope.from || date > scope.to)) continue;
          result.set(row.id, normalizeTransaction(parsed.data, account, this.now()));
        } catch {
          const unreadable = unreadableMovement(row);
          if ("from" in scope && unreadable.bookedOn && (unreadable.bookedOn < scope.from || unreadable.bookedOn > scope.to)) continue;
          rejected.set(row.id, unreadable);
        }
      }
      if (body.next === null) return { transactions: [...result.values()], rejected: [...rejected.values()].filter(row => !result.has(row.id)) };
      const cursor = cursorFrom(body.next, query);
      if (seenCursors.has(cursor)) throw new PluggyClientError("invalid_response");
      seenCursors.add(cursor);
      pageQuery.set("after", cursor);
    }
    throw new PluggyClientError("limit_exceeded");
  }

  private credentialsKey(credentials: PluggyCredentials): string {
    const value = validate(credentialsSchema, credentials, "invalid_request");
    return createHmac("sha256", tokenSalt).update(value.clientId).update("\0").update(value.clientSecret).digest("hex");
  }

  private rememberToken(key: string, entry: TokenEntry): void {
    if (this.tokens.size >= maxCachedTokens && !this.tokens.has(key)) {
      for (const existing of this.tokens.keys()) {
        this.tokens.delete(existing);
        break;
      }
    }
    this.tokens.set(key, entry);
  }

  private async authenticate(credentials: PluggyCredentials, signal?: AbortSignal): Promise<string> {
    const { clientId, clientSecret } = credentials;
    const body = await this.request("/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, clientSecret }),
    }, signal);
    return validate(authSchema, body).apiKey;
  }

  private token(credentials: PluggyCredentials, key: string): TokenEntry {
    const existing = this.tokens.get(key);
    if (existing && existing.expiresAt > this.now()) return existing;
    const entry: TokenEntry = { promise: this.authenticate(credentials), expiresAt: this.now() + tokenTtlMs };
    this.rememberToken(key, entry);
    void entry.promise.catch(() => {
      if (this.tokens.get(key) === entry) this.tokens.delete(key);
    });
    return entry;
  }

  private async get(credentials: PluggyCredentials, target: string, signal?: AbortSignal): Promise<unknown> {
    rejectIfAborted(signal);
    const key = this.credentialsKey(credentials);
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = this.token(credentials, key);
      const apiKey = await entry.promise;
      try {
        return await this.request(target, { headers: { "X-API-KEY": apiKey } }, signal);
      } catch (error) {
        if (!(error instanceof PluggyClientError) || error.code !== "unauthorized") throw error;
        if (this.tokens.get(key) === entry) this.tokens.delete(key);
        if (attempt > 0) throw error;
      }
    }
    throw new PluggyClientError("unauthorized");
  }

  private async request(target: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    const until = AbortSignal.timeout(requestTimeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, until]) : until;
    for (let attempt = 0; attempt < 2; attempt++) {
      rejectIfAborted(requestSignal);
      let response: Response | undefined;
      try {
        response = await this.fetcher(base + target, { ...init, cache: "no-store", redirect: "error", signal: requestSignal });
      } catch {
        rejectIfAborted(requestSignal);
      }
      if (response?.ok) return readJson(response);
      await response?.body?.cancel().catch(() => {});
      const status = response?.status;
      if (status === 401) throw new PluggyClientError("unauthorized", status);
      if (status === 403) throw new PluggyClientError("forbidden", status);
      if (status === 404) throw new PluggyClientError("not_found", status);
      const throttled = status === 429;
      const wait = response ? retryAfter(response.headers.get("retry-after"), this.now()) : undefined;
      if (attempt > 0 || wait !== undefined && wait > maxRetryAfterMs || status !== undefined && !throttled && status < 500) {
        throw new PluggyClientError(throttled ? "rate_limited" : "unavailable", status, wait);
      }
      try {
        await delay(Math.max(wait ?? 0, retryDelayMs) + Math.floor(Math.random() * retryDelayMs), undefined, { signal: requestSignal });
      } catch {
        throw new PluggyClientError("cancelled");
      }
    }
    throw new PluggyClientError("unavailable");
  }
}

export const pluggyClient = new PluggyClient();
