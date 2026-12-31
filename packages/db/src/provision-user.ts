import { countUnmanagedSpaces, provisionParticipant, transferSpaces, type ParticipantAction } from "./auth.js";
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

if (process.argv.includes("--transfer-spaces")) {
  runProvisionCommand({ questions: ["Quem administra hoje: ", "Quem vai administrar: "] }, async (db, [from, to]) => {
    const total = await transferSpaces(db, from!, to!);
    return `${total === 1 ? "1 espaço transferido" : `${total} espaços transferidos`} para ${to}. ${from} continua com permissão de edição.`;
  });
} else {
  runProvisionCommand({ withPassword: action !== "deactivate" }, async (db, [username], password) => {
    await provisionParticipant(db, username!, password, action);
    const unmanaged = action === "deactivate" ? await countUnmanagedSpaces(db, username!) : 0;
    return unmanaged ? `${done} Espaços compartilhados sem administração: ${unmanaged}. Escolha outra pessoa com pnpm db:provision-user --transfer-spaces.` : done;
  });
}
