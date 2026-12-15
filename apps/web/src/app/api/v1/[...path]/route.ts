import { authorize, apiError, domainErrorResponse, readJsonBody } from "@/server/http";
import { financeApplication } from "@/server/finance";
import { withFinanceNotifications } from "@/server/finance-events";
import { financeMutation, financeQuery } from "@/lib/finance-api";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  let access: Awaited<ReturnType<typeof authorize>>;
  try { access = await authorize(request); }
  catch { return apiError("UNAUTHENTICATED", "Entre para continuar.", 401); }
  if (!access.ok) return access.response;
  try {
    const { path } = await context.params;
    return await financeQuery(financeApplication().service, path.join("/"), new URL(request.url));
  } catch (error) { return domainErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  let access: Awaited<ReturnType<typeof authorize>>;
  try { access = await authorize(request, true); }
  catch { return apiError("UNAUTHENTICATED", "Entre para continuar.", 401); }
  if (!access.ok) return access.response;
  const body = await readJsonBody(request, 65536);
  if (!body.ok) return apiError(body.status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON", body.status === 413 ? "Requisição muito grande." : "Corpo JSON inválido.", body.status);
  try {
    const { path } = await context.params;
    const service = withFinanceNotifications(financeApplication().service);
    return await financeMutation(service, path.join("/"), body.data, request.headers, access.client);
  } catch (error) { return domainErrorResponse(error); }
}
