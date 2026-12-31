import { idSchema, SPACE_HEADER } from "@finance/contracts";
import type { FinanceScope, SpaceAccess } from "@finance/db";
import { canWriteSpace, spaceForbidden, spaceReadOnly } from "@finance/domain";
import { cookies } from "next/headers";
import { apiError, domainErrorOf, domainErrorResponse } from "../lib/api-errors";
export { apiError, domainErrorResponse } from "../lib/api-errors";
import { spaceApplication } from "./finance";
import { bearerIsValid, csrfIsValid, CSRF_COOKIE, readSession, SESSION_COOKIE } from "./auth";

type Refused = { ok: false; response: Response };

/** Identifies the caller only. Routes that touch finances use `authorize`, which also resolves the space. */
export async function authenticate(request: Request, write = false): Promise<Refused | { ok: true; client: "mcp" } | { ok: true; client: "web"; userId: string; username: string }> {
  if (bearerIsValid(request)) return { ok: true, client: "mcp" };
  const jar = await cookies();
  const session = await readSession(jar.get(SESSION_COOKIE)?.value);
  if (!session) return { ok: false, response: apiError("UNAUTHENTICATED", "Entre para continuar.", 401) };
  if (write && !csrfIsValid(request, session, jar.get(CSRF_COOKIE)?.value)) {
    return { ok: false, response: apiError("CSRF_REJECTED", "Origem ou token de segurança inválido.", 403) };
  }
  return { ok: true, client: "web", userId: session.userId, username: session.username };
}

async function authenticateWeb(request: Request, write = false) {
  const caller = await authenticate(request, write);
  return caller.ok && caller.client !== "web" ? { ok: false as const, response: apiError("FORBIDDEN", "Entre pela interface para acessar este recurso.", 403) } : caller;
}

/** A person using the interface, inside the space their request names. */
export async function authorizeWeb(request: Request, write = false) {
  const caller = await authenticateWeb(request, write);
  if (!caller.ok) return caller;
  const access = await requestedSpace(caller.userId, request.headers.get(SPACE_HEADER));
  return access ? grant({ ...caller, ...access }, write) : { ok: false as const, response: domainErrorResponse(spaceForbidden()) };
}

export async function authorize(request: Request, write = false) {
  if (!bearerIsValid(request)) return authorizeWeb(request, write);
  let access: SpaceAccess | null;
  // The token was valid: an outage must not read as a credential problem.
  try { access = await serviceSpace(); }
  catch { return { ok: false as const, response: apiError("SERVICE_UNAVAILABLE", "Não foi possível acessar o banco agora. Tente novamente em instantes.", 503) }; }
  return access ? grant({ client: "mcp" as const, ...access }, write) : { ok: false as const, response: serviceSpaceUnavailable() };
}

function grant<Access extends SpaceAccess>(access: Access, write: boolean) {
  if (write && !canWriteSpace(access.role)) return { ok: false as const, response: domainErrorResponse(spaceReadOnly()) };
  const scope: FinanceScope = { spaceId: access.spaceId, actor: { userId: access.userId } };
  return { ...access, ok: true as const, scope };
}

/**
 * For reads that only touch finances: the space is resolved and checked inside the read's own transaction, without a query before it.
 * Answer a refusal with `readErrorResponse`.
 */
export async function authorizeRead(request: Request): Promise<Refused | { ok: true; client: "mcp" | "web"; scope: FinanceScope }> {
  if (!bearerIsValid(request)) return authorizeWebRead(request);
  const configured = serviceSpaceId();
  return configured === false ? { ok: false, response: serviceSpaceUnavailable() } : { ok: true, client: "mcp", scope: { spaceId: configured, actor: "service" } };
}

export async function authorizeWebRead(request: Request): Promise<Refused | { ok: true; client: "web"; userId: string; scope: FinanceScope }> {
  const caller = await authenticateWeb(request);
  if (!caller.ok) return caller;
  const requested = request.headers.get(SPACE_HEADER);
  if (requested !== null && !idSchema.safeParse(requested).success) return { ok: false, response: domainErrorResponse(spaceForbidden()) };
  const { userId } = caller;
  return { ok: true, client: "web", userId, scope: { spaceId: requested, actor: { userId } } };
}

/** For the service token a refused space is a configuration problem, not a denied request. */
export function readErrorResponse(error: unknown, client: "mcp" | "web") {
  return client === "mcp" && domainErrorOf(error)?.code === "SPACE_FORBIDDEN" ? serviceSpaceUnavailable() : domainErrorResponse(error);
}

/** Without a requested space, the user's own one. An unknown space reads the same as someone else's. */
export async function requestedSpace(userId: string, spaceId: string | null) {
  if (spaceId === null) return spaceApplication().access(userId);
  return idSchema.safeParse(spaceId).success ? spaceApplication().access(userId, spaceId) : null;
}

/** Service credentials reach one space, chosen by the operator and never by the request. */
export async function serviceSpace() {
  const configured = serviceSpaceId();
  return configured === false ? null : spaceApplication().serviceAccess(configured ?? undefined);
}

/** Null stands for the owner's own space, and false for an invalid configuration. */
function serviceSpaceId() {
  const configured = process.env.SERVICE_SPACE_ID?.trim() || null;
  return configured === null || idSchema.safeParse(configured).success ? configured : false;
}

export const serviceSpaceUnavailable = () => apiError("SPACE_UNAVAILABLE", "O espaço das integrações não está disponível. Confira SERVICE_SPACE_ID.", 503);

export async function readJsonBody(request: Request, maxBytes: number): Promise<{ ok: true; data: unknown } | { ok: false; status: number }> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); return { ok: false, status: 413 }; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { ok: true, data: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch { return { ok: false, status: 400 }; }
}
