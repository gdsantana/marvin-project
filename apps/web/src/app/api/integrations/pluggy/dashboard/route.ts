import { pluggyRangeSchema } from "@finance/contracts";
import { credentialsFor, pluggyApplication } from "@/server/pluggy/application";
import { readPluggyDashboard, supportsPluggyRange } from "@/server/pluggy/dashboard";
import { PluggyHttpError, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";

export async function GET(request: Request) {
  return withPluggyWeb(request, false, async userId => {
    const range = pluggyRangeSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!range.success) {
      throw new PluggyHttpError("VALIDATION_ERROR", "Confira o período informado.", 422);
    }
    if (!supportsPluggyRange(range.data)) {
      return pluggyResponse({
        source: "pluggy", ...range.data, generatedAt: new Date().toISOString(),
        coverage: "unavailable", connections: [], accounts: [],
      });
    }
    const { repository } = pluggyApplication();
    const settings = await repository.getSettings(userId);
    if (!settings) throw new PluggyHttpError("NOT_FOUND", "Configure o Meu Pluggy para consultar o extrato.", 404);
    const connections = await repository.listConnections(userId);
    const snapshot = await readPluggyDashboard(userId, settings.revision, credentialsFor(settings), connections, range.data);
    if ((await repository.getSettings(userId))?.revision !== settings.revision) {
      throw new PluggyHttpError("CONFLICT", "A configuração mudou. Atualize a consulta.", 409);
    }
    return pluggyResponse(snapshot);
  });
}
