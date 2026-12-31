import { dashboardPreferencesResponseSchema, dashboardPreferencesUpdateSchema } from "@finance/contracts";
import { authApplication } from "@/server/auth";
import { apiError, authenticate, authorize, readJsonBody } from "@/server/http";

export async function GET(request: Request) {
  try {
    const access = await authorize(request);
    if (!access.ok) return access.response;
    const data = await authApplication().readDashboardPreferences(access.userId);
    if (!data) return apiError("NOT_FOUND", "Usuário não configurado.", 404);
    return Response.json(dashboardPreferencesResponseSchema.parse({ ok: true, data }), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError("AUTH_UNAVAILABLE", "Não foi possível consultar a preferência. Tente novamente.", 503);
  }
}

export async function PATCH(request: Request) {
  try {
    const access = await authenticate(request, true);
    if (!access.ok) return access.response;
    if (access.client !== "web") return apiError("FORBIDDEN", "Entre pela interface para alterar suas preferências.", 403);
    const body = await readJsonBody(request, 1024);
    if (!body.ok) return apiError("VALIDATION_ERROR", "Confira os campos informados.", body.status);
    const update = dashboardPreferencesUpdateSchema.safeParse(body.data);
    if (!update.success) return apiError("VALIDATION_ERROR", "Confira os campos informados.", 400);
    const data = await authApplication().updateDashboardPreferences(access.userId, update.data);
    if (!data) return apiError("UNAUTHENTICATED", "Entre para continuar.", 401);
    return Response.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError("AUTH_UNAVAILABLE", "Não foi possível salvar a preferência. Tente novamente.", 503);
  }
}
