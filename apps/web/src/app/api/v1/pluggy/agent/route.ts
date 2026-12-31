import { idempotencyKeySchema, pluggyAgentObservationSchema, pluggyAgentProposalResultSchema, pluggyAgentProposalSchema } from "@finance/contracts";
import { maskPersonalDocuments } from "@finance/domain";
import { pluggyApplication } from "@/server/pluggy/application";
import { pluggyBearerIsValid } from "@/server/pluggy/auth";
import { PluggyHttpError, pluggyBody, pluggyError, pluggyResponse } from "@/server/pluggy/http";

async function withAgent(request: Request, handler: (settings: Awaited<ReturnType<ReturnType<typeof pluggyApplication>["repository"]["getActiveSettings"]>>) => Promise<Response>) {
  try {
    if (!pluggyBearerIsValid(request, "agent")) throw new PluggyHttpError("UNAUTHENTICATED", "Credencial de revisão inválida.", 401);
    const { repository } = pluggyApplication();
    return await handler(await repository.getActiveSettings());
  } catch (error) {
    return pluggyError(error);
  }
}

export async function GET(request: Request) {
  return withAgent(request, async settings => {
    if (!settings?.reconciliationEnabled) return pluggyResponse([]);
    const { repository, service } = pluggyApplication();
    const [observations, accounts] = await Promise.all([repository.listObservations(settings.userId, { limit: 25, withoutContext: true }), service.listAccounts()]);
    return pluggyResponse(observations.map(row => pluggyAgentObservationSchema.parse({
      id: row.id, version: row.version, description: maskPersonalDocuments(row.description), amountMinor: row.amountMinor.toString(),
      occurredOn: row.occurredOn, bookedOn: row.bookedOn, kind: row.kind, status: row.status, state: row.state,
      linkedTransactionId: row.linkedTransactionId, removedAt: row.removedAt?.toISOString() ?? null,
      candidates: row.candidates.slice(0, 5).map(candidate => ({ ...candidate, description: maskPersonalDocuments(candidate.description) })), accountName: accounts.find(account => account.id === row.accountId)?.name ?? null,
    })));
  });
}

export async function POST(request: Request) {
  return withAgent(request, async settings => {
    if (!settings?.reconciliationEnabled) throw new PluggyHttpError("CONFLICT", "A conferência da Pluggy está pausada.", 409);
    if (!idempotencyKeySchema.safeParse(request.headers.get("idempotency-key")).success) {
      throw new PluggyHttpError("VALIDATION_ERROR", "Informe a chave de idempotência.", 400);
    }
    const input = await pluggyBody(request, pluggyAgentProposalSchema);
    const { repository } = pluggyApplication();
    const saved = await repository.saveProposal(settings.userId, input.observationId, input.observationVersion, input.context);
    const current = saved ?? await repository.getObservation(settings.userId, input.observationId);
    if (!current || current.version !== input.observationVersion + 1 || current.proposalContext !== input.context || current.state === "resolved") {
      throw new PluggyHttpError("CONFLICT", "A pendência mudou. Consulte-a novamente.", 409);
    }
    return pluggyResponse(pluggyAgentProposalResultSchema.parse({ observationId: current.id, observationVersion: current.version }));
  });
}
