import { idSchema, SPACE_HEADER } from "@finance/contracts";
import type { FinanceScope, SpaceAccess } from "@finance/db";
import { canWriteSpace, spaceForbidden, spaceReadOnly } from "@finance/domain";
import { cookies } from "next/headers";
import { apiError, domainErrorResponse } from "../lib/api-errors";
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

/** A person using the interface, inside the space their request names. */
export async function authorizeWeb(request: Request, write = false) {
  const caller = await authenticate(request, write);
  if (!caller.ok) return caller;
  if (caller.client !== "web") return { ok: false as const, response: apiError("FORBIDDEN", "Entre pela interface para acessar este recurso.", 403) };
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

/** Without a requested space, the user's own one. An unknown space reads the same as someone else's. */
export async function requestedSpace(userId: string, spaceId: string | null) {
  if (spaceId === null) return spaceApplication().access(userId);
  return idSchema.safeParse(spaceId).success ? spaceApplication().access(userId, spaceId) : null;
}

/** Service credentials reach one space, chosen by the operator and never by the request. */
export async function serviceSpace() {
  const configured = process.env.SERVICE_SPACE_ID?.trim();
  if (configured && !idSchema.safeParse(configured).success) return null;
  return spaceApplication().serviceAccess(configured || undefined);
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
