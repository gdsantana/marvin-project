import { domainErrorCodeSchema, type DomainErrorCode } from "@finance/contracts";

export function apiError(code: string, message: string, status: number) {
  return Response.json({ ok: false, error: { code, message } }, { status });
}

export function domainErrorStatus(code: DomainErrorCode) {
  if (code === "NOT_FOUND") return 404;
  if (code === "SPACE_FORBIDDEN" || code === "SPACE_READ_ONLY") return 403;
  return code === "CONFLICT" || code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
}

/** Reads the error by its code: bundling may load DomainError twice, which defeats instanceof. */
export function domainErrorOf(error: unknown) {
  if (!error || typeof error !== "object") return null;
  const { code: candidate, message, details } = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = domainErrorCodeSchema.safeParse(candidate);
  if (!code.success || typeof message !== "string") return null;
  return { code: code.data, message, ...(details && typeof details === "object" && !Array.isArray(details) ? { details } : {}) };
}

export function domainErrorResponse(error: unknown) {
  const known = domainErrorOf(error);
  return known
    ? Response.json({ ok: false, error: known }, { status: domainErrorStatus(known.code) })
    : apiError("INTERNAL_ERROR", "Não foi possível concluir a solicitação.", 500);
}
