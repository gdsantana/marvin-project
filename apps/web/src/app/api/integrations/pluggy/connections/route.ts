import {
  pluggyAccountLinkSchema, pluggyAccountLinksSchema, pluggyConnectionInputSchema, pluggyConnectionRemoveSchema, pluggyConnectionReplaceSchema, pluggyConnectionSchema,
} from "@finance/contracts";
import { z } from "zod";
import { credentialsFor, pluggyApplication } from "@/server/pluggy/application";
import { pluggyClient, pluggyErrorStatus, type PluggyAccount } from "@/server/pluggy/client";
import { PluggyHttpError, pluggyBody, pluggyResponse, withPluggyWeb } from "@/server/pluggy/http";

export async function GET(request: Request) {
  return withPluggyWeb(request, false, async userId => {
    const { repository } = pluggyApplication();
    const settings = await repository.getSettings(userId);
    if (!settings) return pluggyResponse([]);
    const credentials = credentialsFor(settings);
    const [connections, links] = await Promise.all([repository.listConnections(userId), repository.listAccountLinks(userId)]);
    const data = await Promise.all(connections.map(async connection => {
      const linked = new Map(links.filter(link => link.connectionId === connection.id).map(link => [link.externalAccountId, link]));
      const hasLinks = linked.size > 0;
      try {
        const item = await pluggyClient.getItem(credentials, connection.itemId, request.signal);
        const accounts = item.status === "expired" || item.status === "unavailable"
          ? [] : await pluggyClient.listAccounts(credentials, connection.itemId, request.signal);
        return pluggyConnectionSchema.parse({
          ...connection, status: item.status, lastCollectedAt: item.lastCollectedAt, hasLinks,
          accounts: accounts.map(account => ({
            externalAccountId: account.externalAccountId, name: account.name, type: account.type,
            linkedAccountId: linked.get(account.externalAccountId)?.accountId ?? null, unreadable: linked.get(account.externalAccountId)?.unreadable ?? [],
          })),
        });
      } catch (error) {
        return pluggyConnectionSchema.parse({ ...connection, status: pluggyErrorStatus(error), lastCollectedAt: null, hasLinks, accounts: [] });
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
      throw new PluggyHttpError("PLUGGY_CONNECTION_LIMIT", "O Pluggy Passport permite até cinco conexões. Remova uma para cadastrar outra.", 422);
    }
    await pluggyClient.getItem(credentialsFor(settings), input.itemId, request.signal);
    const connection = await repository.addConnection(userId, settings.revision, input);
    if (!connection) throw new PluggyHttpError("CONFLICT", "A conexão já está cadastrada ou a configuração mudou.", 409);
    return pluggyResponse({ id: connection.id }, 201);
  });
}

async function changeConnection(userId: string, connectionId: string, itemId: string | null, signal: AbortSignal) {
  const { repository } = pluggyApplication();
  const settings = await repository.getSettings(userId);
  if (!settings || !(await repository.listConnections(userId)).some(connection => connection.id === connectionId)) {
    throw new PluggyHttpError("NOT_FOUND", "Conexão Pluggy não encontrada.", 404);
  }
  if (itemId !== null) {
    // The current links are only dropped for an item that can replace them.
    const credentials = credentialsFor(settings);
    const item = await pluggyClient.getItem(credentials, itemId, signal);
    if (item.status === "expired" || item.status === "unavailable" || !(await pluggyClient.listAccounts(credentials, itemId, signal)).length) {
      throw new PluggyHttpError("VALIDATION_ERROR", "O novo Item ID não tem contas disponíveis. Confira a conexão no Pluggy Passport.", 422);
    }
  }
  if (!await repository.changeConnection(userId, settings.revision, connectionId, itemId)) {
    throw new PluggyHttpError("CONFLICT", "O Item ID já foi cadastrado ou a configuração mudou. Para reutilizar um Item ID removido, adicione-o como conexão.", 409);
  }
  return pluggyResponse(null);
}

export async function PUT(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const { connectionId, itemId } = await pluggyBody(request, pluggyConnectionReplaceSchema);
    return changeConnection(userId, connectionId, itemId, request.signal);
  });
}

export async function DELETE(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const { connectionId } = await pluggyBody(request, pluggyConnectionRemoveSchema);
    return changeConnection(userId, connectionId, null, request.signal);
  });
}

function matchesAccount(account: PluggyAccount, type: string) {
  return account.type === "credit_card" ? type === "credit_card" : type === "checking" || type === "savings";
}

export async function PATCH(request: Request) {
  return withPluggyWeb(request, true, async userId => {
    const input = await pluggyBody(request, z.union([pluggyAccountLinksSchema, pluggyAccountLinkSchema]), 512_000);
    const links = Array.isArray(input) ? input : [input];
    const { repository, service } = pluggyApplication();
    const [settings, connections] = await Promise.all([repository.getSettings(userId), repository.listConnections(userId)]);
    const byId = new Map(connections.map(connection => [connection.id, connection]));
    if (!settings || links.some(link => !byId.has(link.connectionId))) {
      throw new PluggyHttpError("NOT_FOUND", "Conexão Pluggy não encontrada.", 404);
    }
    const assignments = links.filter(link => link.accountId !== null);
    if (assignments.length > 0) {
      const credentials = credentialsFor(settings);
      const connectionIds = [...new Set(assignments.map(link => link.connectionId))];
      const [localAccounts, externalAccounts] = await Promise.all([
        service.listAccounts(),
        Promise.all(connectionIds.map(async id => [
          id, await pluggyClient.listAccounts(credentials, byId.get(id)!.itemId, request.signal),
        ] as const)),
      ]);
      const externalByConnection = new Map(externalAccounts);
      for (const link of assignments) {
        const local = localAccounts.find(account => account.id === link.accountId && !account.isArchived);
        const external = externalByConnection.get(link.connectionId)?.find(account => account.externalAccountId === link.externalAccountId);
        if (!local || !external || !matchesAccount(external, local.type) || local.currency !== external.currency) {
          throw new PluggyHttpError("VALIDATION_ERROR", "Selecione contas compatíveis para os vínculos.", 422);
        }
      }
    }
    if (!await repository.saveAccountLinks(userId, settings.revision, links)) {
      throw new PluggyHttpError("CONFLICT", "Os vínculos mudaram ou uma conta já está vinculada.", 409);
    }
    return pluggyResponse(null);
  });
}
