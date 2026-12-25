import { provisionParticipant, type ParticipantAction } from "./auth.js";
import { runProvisionCommand } from "./provision-prompt.js";

const action: ParticipantAction = process.argv.includes("--deactivate") ? "deactivate"
  : process.argv.includes("--reactivate") ? "reactivate"
  : process.argv.includes("--reset-password") ? "reset-password" : "create";
const done = {
  create: "Usuário criado com um espaço próprio e vazio. Convide-o em Configurações para compartilhar outro espaço.",
  "reset-password": "Senha redefinida. As sessões anteriores foram encerradas.",
  reactivate: "Usuário reativado com a nova senha. Ele volta a acessar os espaços em que participa.",
  deactivate: "Usuário desativado. As sessões foram encerradas; os dados compartilhados foram preservados.",
}[action];

runProvisionCommand({ withPassword: action !== "deactivate", done },
  (db, username, password) => provisionParticipant(db, username, password, action));
