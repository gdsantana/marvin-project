import { DomainError } from "@finance/domain";

export function apiError(code: string, message: string, status: number) {
  return Response.json({ ok: false, error: { code, message } }, { status });
}

export function domainErrorResponse(error: unknown) {
  if (!(error instanceof DomainError)) return apiError("INTERNAL_ERROR", "Não foi possível concluir a solicitação.", 500);
  const status = error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
  return Response.json({ ok: false, error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } }, { status });
}
