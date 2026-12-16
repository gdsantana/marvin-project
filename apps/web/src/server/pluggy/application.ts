import { financeApplication } from "../finance";
import { decryptPluggySecret } from "./secret";

export function pluggyApplication() {
  const { pluggyRepository, service } = financeApplication();
  if (!pluggyRepository) throw new Error("Integração Pluggy indisponível.");
  return { repository: pluggyRepository, service };
}

export function credentialsFor(settings: { userId: string; clientId: string; encryptedSecret: string }) {
  return { clientId: settings.clientId, clientSecret: decryptPluggySecret(settings.encryptedSecret, settings) };
}
