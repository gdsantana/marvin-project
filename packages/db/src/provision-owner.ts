import { provisionOwner } from "./auth.js";
import { runProvisionCommand } from "./provision-prompt.js";

runProvisionCommand({ withPassword: true }, async (db, [username], password) => {
  await provisionOwner(db, username!, password ?? "", process.argv.includes("--reset-password"));
  return "Conta proprietária configurada. Entre com usuário e senha.";
});
