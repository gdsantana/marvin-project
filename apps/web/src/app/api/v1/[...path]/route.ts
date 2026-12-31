import { authorize, authorizeRead, apiError, domainErrorResponse, readErrorResponse, readJsonBody } from "@/server/http";
import { financeApplication } from "@/server/finance";
import { notifyFinanceChanges, withFinanceNotifications } from "@/server/finance-events";
import { PluggyPossibleDuplicateError, withManualPluggyGuard } from "@/server/pluggy/manual";
import { financeMutation, financeQuery } from "@/lib/finance-api";
import { authApplication } from "@/server/auth";
import { currentPeriod } from "@/components/finance-format";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  let access: Awaited<ReturnType<typeof authorizeRead>>;
  try { access = await authorizeRead(request); }
  catch { return apiError("UNAUTHENTICATED", "Entre para continuar.", 401); }
  if (!access.ok) return access.response;
  const { client, scope } = access;
  try {
    const { path } = await context.params;
    const url = new URL(request.url), route = path.join("/");
    if (route === "overview" && !url.searchParams.has("from") && !url.searchParams.has("to")) {
      const person = await authorize(request);
      if (!person.ok) return person.response;
      const preferences = await authApplication().readDashboardPreferences(person.userId);
      if (!preferences) return apiError("NOT_FOUND", "Usuário não configurado.", 404);
      const { from, to } = currentPeriod(preferences);
      url.searchParams.set("from", from); url.searchParams.set("to", to);
      if (preferences.periodMode === "financial") url.searchParams.set("cycleStartDay", String(preferences.cycleStartDay));
    }
    return await financeQuery(financeApplication(scope).service, route, url, error => readErrorResponse(error, client));
  } catch (error) { return readErrorResponse(error, client); }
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
    const { service: finance, pluggyManualGuard } = financeApplication(access.scope);
    const service = withFinanceNotifications(finance, access.spaceId);
    return await financeMutation(service, path.join("/"), body.data, request.headers, access.client,
      async (input, key, execute) => {
        const result = await withManualPluggyGuard(pluggyManualGuard, access, request, input, key, finance, execute);
        if (key) notifyFinanceChanges(access.spaceId);
        return result;
      },
      error => error instanceof PluggyPossibleDuplicateError
        ? Response.json({ ok: false, error: { code: "PLUGGY_POSSIBLE_DUPLICATE", message: error.message, details: error.details } }, { status: 409, headers: { "Cache-Control": "no-store" } })
        : undefined,
      access.client === "web" ? access.username : undefined);
  } catch (error) { return domainErrorResponse(error); }
}
