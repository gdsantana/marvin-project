import { pluggyCronTriggerSchema } from "@finance/contracts";
import { apiError, readJsonBody } from "@/server/http";
import type { SpaceAccess } from "@finance/db";
import { credentialsFor, pluggyApplication } from "../application";
import { pluggyClient } from "../client";
import { runPluggySync } from "./index";

export async function sendPluggySync(request: Request, { userId, spaceId }: SpaceAccess, scheduled: boolean) {
  const body = await readJsonBody(request, 1024);
  if (!body.ok) return apiError("VALIDATION_ERROR", "Confira os campos informados.", body.status);
  const trigger = pluggyCronTriggerSchema.safeParse(body.data);
  if (!trigger.success) return apiError("VALIDATION_ERROR", "Informe um identificador válido para a conferência.", 400);
  const { repository, service } = pluggyApplication({ spaceId, actor: { userId } });
  const settings = await repository.getSettings(userId);
  const data = await runPluggySync({
    repository,
    service,
    client: pluggyClient,
    credentials: () => credentialsFor(settings!),
  }, settings, { requestId: trigger.data.requestId, scheduled }, { signal: request.signal });
  return Response.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
}
