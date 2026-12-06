import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { idempotencyKeySchema, type PreviewTransactionInput } from "@finance/contracts";
import type { createPluggyManualGuard, PluggyManualEvidence } from "@finance/db";
import { FinanceService } from "@finance/domain";

type Access = { client: "web"; userId: string } | { client: "mcp" };
type Guard = ReturnType<typeof createPluggyManualGuard>;
const confirmationHeader = "X-Pluggy-Confirm-Separate";
const confirmationTtl = 10 * 60_000;
const confirmationKey = randomBytes(32);
const duplicateMessage = "Um lançamento semelhante já está vinculado à Pluggy. Revise antes de registrar separadamente.";

export class PluggyPossibleDuplicateError extends Error {
  constructor(readonly details: { matches: PluggyManualEvidence["matches"]; confirmationToken?: string }) {
    super(duplicateMessage);
    this.name = "PluggyPossibleDuplicateError";
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
}

function signature(csrf: string, key: string, input: PreviewTransactionInput, evidence: PluggyManualEvidence, expiresAt: number): Buffer {
  return createHmac("sha256", confirmationKey)
    .update(JSON.stringify([csrf, key, canonical(input), evidence, expiresAt]))
    .digest();
}

function signedInput(input: PreviewTransactionInput) {
  if (input.operation === "income") return { accountId: input.accountId, amountMinor: BigInt(input.amountMinor), kind: "income" as const };
  if (input.operation === "expense") return { accountId: input.accountId, amountMinor: -BigInt(input.amountMinor), kind: "expense" as const };
  if (input.operation === "credit_purchase" && input.installmentCount === 1) {
    return { accountId: input.cardAccountId, amountMinor: -BigInt(input.totalAmountMinor), kind: "expense" as const };
  }
  return null;
}

export async function withManualPluggyGuard<T>(
  guard: Guard | undefined,
  access: Access,
  request: Request,
  input: PreviewTransactionInput,
  key: string | undefined,
  originalService: FinanceService,
  work: (service: FinanceService) => Promise<T>,
): Promise<T> {
  const signed = signedInput(input);
  if (!guard || !signed) return work(originalService);
  const csrf = access.client === "web" ? request.headers.get("x-csrf-token") : null;
  const proofKey = key ?? idempotencyKeySchema.safeParse(request.headers.get("idempotency-key")).data;
  const token = request.headers.get(confirmationHeader);
  const match = token ? /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token) : null;
  const result = await guard({
    ...signed,
    ...(access.client === "web" ? { userId: access.userId } : {}),
    occurredOn: input.occurredOn,
    idempotencyKey: key,
  }, evidence => {
    if (!csrf || !proofKey || !match || access.client !== "web" || evidence.userId !== access.userId) return false;
    const expiresAt = Number(match[1]);
    const now = Date.now();
    if (expiresAt <= now || expiresAt > now + confirmationTtl) return false;
    return timingSafeEqual(Buffer.from(match[2], "base64url"), signature(csrf, proofKey, input, evidence, expiresAt));
  }, tx => work(new FinanceService({ transaction: callback => callback(tx) })));
  if (result.type === "completed") return result.value;

  const details: PluggyPossibleDuplicateError["details"] = { matches: result.evidence.matches.slice(0, 20) };
  if (csrf && proofKey && access.client === "web" && result.evidence.userId === access.userId) {
    const expiresAt = Date.now() + confirmationTtl;
    details.confirmationToken = `${expiresAt}.${signature(csrf, proofKey, input, result.evidence, expiresAt).toString("base64url")}`;
  }
  throw new PluggyPossibleDuplicateError(details);
}
