import { pluggyAccountLinkSchema, pluggyConnectionInputSchema, pluggyConnectionSchema } from "@finance/contracts";
import { credentialsFor, pluggyApplication } from "@/server/pluggy/application";
import { pluggyClient, type PluggyAccount } from "@/server/pluggy/client";
import { PluggyHttpError, pluggyBody, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";

export async function GET(request: Request) {
  return withPluggyWeb(request, false, async userId => {
    const { repository } = pluggyApplication();
    const settings = await repository.getSettings(userId);
    if (!settings) return pluggyResponse([]);
    const credentials = credentialsFor(settings);
    const [connections, links] = await Promise.all([repository.listConnections(userId), repository.listAccountLinks(userId)]);
    const data = await Promise.all(connections.map(async connection => {
      try {
        const item = await pluggyClient.getItem(credentials, connection.itemId, request.signal);
        const accounts = item.status === "expired" || item.status === "unavailable"
          ? [] : await pluggyClient.listAccounts(credentials, connection.itemId, request.signal);
        return pluggyConnectionSchema.parse({
          ...connection, status: item.status, lastCollectedAt: item.lastCollectedAt,
          accounts: accounts.map(account => ({
            externalAccountId: account.externalAccountId, name: account.name, type: account.type,
            linkedAccountId: links.find(link => link.connectionId === connection.id && link.externalAccountId === account.externalAccountId)?.accountId ?? null,
          })),
        });
      } catch {
        return pluggyConnectionSchema.parse({ ...connection, status: "unavailable", lastCollectedAt: null, accounts: [] });
      }
    }));
    if ((await repository.getSettings(userId))?.revision !== settings.revision) {
      throw new PluggyHttpError("CONFLICT", "A configuração mudou. Recarregue e tente novamente.", 409);
    }
    return pluggyResponse(data);
  });
}

export async function POST(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const input = await pluggyBody(request, pluggyConnectionInputSchema);
    const { repository } = pluggyApplication();
    const settings = await repository.getSettings(userId);
    if (!settings) throw new PluggyHttpError("VALIDATION_ERROR", "Cadastre as credenciais da Pluggy.", 400);
    if ((await repository.listConnections(userId)).length >= 5) {
      throw new PluggyHttpError("PLUGGY_CONNECTION_LIMIT", "O Meu Pluggy permite até cinco conexões cadastradas.", 422);
    }
    await pluggyClient.getItem(credentialsFor(settings), input.itemId, request.signal);
    const connection = await repository.addConnection(userId, settings.revision, input);
    if (!connection) throw new PluggyHttpError("CONFLICT", "A conexão já está cadastrada ou a configuração mudou.", 409);
    return pluggyResponse({ id: connection.id }, 201);
  });
}

function matchesAccount(account: PluggyAccount, type: string) {
  return account.type === "credit_card" ? type === "credit_card" : type === "checking" || type === "savings";
}

export async function PATCH(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const input = await pluggyBody(request, pluggyAccountLinkSchema);
    const { repository, service } = pluggyApplication();
    const settings = await repository.getSettings(userId);
    const connection = (await repository.listConnections(userId)).find(connection => connection.id === input.connectionId);
    if (!settings || !connection) throw new PluggyHttpError("NOT_FOUND", "Conexão Pluggy não encontrada.", 404);
    if (input.accountId === null) {
      if (!await repository.removeAccountLink(userId, settings.revision, input.connectionId, input.externalAccountId)) {
        throw new PluggyHttpError("CONFLICT", "O vínculo mudou. Recarregue e tente novamente.", 409);
      }
      return pluggyResponse(null);
    }
    const localAccount = (await service.listAccounts()).find(account => account.id === input.accountId && !account.isArchived);
    const externalAccount = (await pluggyClient.listAccounts(credentialsFor(settings), connection.itemId, request.signal))
      .find(account => account.externalAccountId === input.externalAccountId);
    if (!localAccount || !externalAccount || !matchesAccount(externalAccount, localAccount.type) || localAccount.currency !== externalAccount.currency) {
      throw new PluggyHttpError("VALIDATION_ERROR", "Selecione contas compatíveis para o vínculo.", 422);
    }
    const linked = await repository.saveAccountLink(userId, settings.revision, { ...input, accountId: input.accountId });
    if (!linked) throw new PluggyHttpError("CONFLICT", "O vínculo mudou. Recarregue e tente novamente.", 409);
    return pluggyResponse(null);
  });
}
