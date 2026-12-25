import { provisionOwner } from "./auth.js";
import { runProvisionCommand } from "./provision-prompt.js";

runProvisionCommand({ withPassword: true, done: "Conta proprietária configurada. Entre com usuário e senha." },
  (db, username, password) => provisionOwner(db, username, password ?? "", process.argv.includes("--reset-password")));
