import { pluggySettingsPatchSchema, pluggySettingsSchema } from "@finance/contracts";
import { todayCivil } from "@/components/finance-format";
import { credentialsFor, type PluggyApplication } from "@/server/pluggy/application";
import { pluggyClient } from "@/server/pluggy/client";
import { PluggyHttpError, pluggyBody, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";
import { encryptPluggySecret } from "@/server/pluggy/secret";

async function readSettings(userId: string, repository: PluggyApplication["repository"]) {
  const [settings, lastRun] = await Promise.all([repository.getSettings(userId), repository.lastRun(userId)]);
  return pluggySettingsSchema.parse({
    clientId: settings?.clientId ?? null,
    configured: Boolean(settings),
    reconciliationEnabled: settings?.reconciliationEnabled ?? false,
    fromOn: settings?.fromOn ?? null,
    lastRunAt: lastRun?.finishedAt?.toISOString() ?? null,
  });
}

export async function GET(request: Request) {
  return withPluggyWeb(request, false, async (userId, { repository }) => pluggyResponse(await readSettings(userId, repository)));
}

export async function PATCH(request: Request) {
  return withPluggyWeb(request, true, async (userId, { repository }) => {
    const update = await pluggyBody(request, pluggySettingsPatchSchema);
    const previous = await repository.getSettings(userId);
    const clientId = update.clientId ?? previous?.clientId;
    // Movements of the old application cannot be reviewed until its connections are replaced, so a new one starts paused.
    const replaced = previous !== null && previous.clientId !== clientId;
    const reconciliationEnabled = !replaced && (update.reconciliationEnabled ?? previous?.reconciliationEnabled ?? false);
    const fromOn = update.fromOn ?? previous?.fromOn ?? null;
    if (!clientId || ((!previous || clientId !== previous.clientId) && !update.clientSecret)) {
      throw new PluggyHttpError("VALIDATION_ERROR", "Informe o Client ID e uma nova chave.", 400);
    }
    const today = todayCivil();
    const earliest = new Date(Date.parse(today) - 90 * 86_400_000).toISOString().slice(0, 10);
    if ((reconciliationEnabled && !fromOn) || (update.fromOn && (update.fromOn < earliest || update.fromOn > today))) {
      throw new PluggyHttpError("VALIDATION_ERROR", "Escolha uma data inicial entre hoje e 90 dias atrás.", 400);
    }

    let encryptedSecret = previous?.encryptedSecret;
    if (update.clientSecret) {
      // Item IDs belong to one application, so the saved ones are not checked here. Each connection reports its own state.
      await pluggyClient.validateCredentials({ clientId, clientSecret: update.clientSecret }, request.signal);
      encryptedSecret = encryptPluggySecret(update.clientSecret, { userId, clientId });
    }
    if (!encryptedSecret) throw new PluggyHttpError("VALIDATION_ERROR", "Informe uma chave da Pluggy.", 400);
    const saved = await repository.saveSettings(userId, previous?.revision ?? null, { clientId, encryptedSecret, reconciliationEnabled, fromOn });
    if (!saved) throw new PluggyHttpError("CONFLICT", "A configuração mudou. Recarregue e tente novamente.", 409);
    if (previous && update.clientSecret) {
      try { pluggyClient.invalidateCredentials(credentialsFor(previous)); } catch { /* previous envelope may use a retired key */ }
    }
    return pluggyResponse(await readSettings(userId, repository));
  });
}
