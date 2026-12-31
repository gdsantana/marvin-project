import type { FinanceScope } from "@finance/db";
import { financeApplication } from "../finance";
import { decryptPluggySecret } from "./secret";

export type PluggyApplication = ReturnType<typeof pluggyApplication>;

export function pluggyApplication(scope: FinanceScope) {
  const { pluggyRepository, service } = financeApplication(scope);
  if (!pluggyRepository) throw new Error("Integração Pluggy indisponível.");
  return { repository: pluggyRepository, service };
}

export function credentialsFor(settings: { userId: string; clientId: string; encryptedSecret: string }) {
  return { clientId: settings.clientId, clientSecret: decryptPluggySecret(settings.encryptedSecret, settings) };
}
