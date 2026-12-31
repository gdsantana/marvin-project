import { requestPassword } from "./password-prompt.js";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { sql } from "drizzle-orm";
import { createDatabase, type Database } from "./client.js";
import { ownerDatabaseUrl, OwnerProvisionError, ownerProvisionErrorMessage } from "./provision-config.js";

type ProvisionOptions = { withPassword?: boolean; /** One username is asked for each question. */ questions?: string[] };
/** Returns what to tell the operator. */
type Provision = (db: Database, usernames: string[], password: string | null) => Promise<string>;

/** Asks for credentials in the operator's terminal, without echoing the password. */
async function provisionFromTerminal({ withPassword = false, questions = ["Usuário: "] }: ProvisionOptions, provision: Provision) {
  if (!process.stdin.isTTY) throw new OwnerProvisionError("Execute em terminal interativo.");
  const { db, pool } = createDatabase(ownerDatabaseUrl(), { connectionTimeoutMillis: 5000 });
  try {
    const tables = await db.execute<{ ready: boolean }>(sql`SELECT to_regclass('auth_users') IS NOT NULL AND to_regclass('auth_sessions') IS NOT NULL AND to_regclass('auth_login_attempts') IS NOT NULL AND to_regclass('space_members') IS NOT NULL AS ready`);
    if (!tables.rows[0]?.ready) throw new OwnerProvisionError("Tabelas de autenticação ou de espaços ausentes. Aplique pnpm db:migrate com DATABASE_URL apontando para o mesmo banco antes de criar a conta.");
    let hidden = false;
    const output = new Writable({ write(chunk, encoding, callback) { if (!hidden) process.stdout.write(chunk, encoding); callback(); } });
    const prompt = createInterface({ input: process.stdin, output, terminal: true });
    const usernames: string[] = [];
    let password: string | null = null;
    try {
      while (usernames.length < questions.length) {
        const username = (await prompt.question(questions[usernames.length]!)).trim().toLowerCase();
        if (/^[a-z0-9][a-z0-9_.-]{2,63}$/.test(username)) { usernames.push(username); continue; }
        process.stdout.write("Use 3 a 64 caracteres: letras, números, ponto, sublinhado ou hífen, começando por letra ou número. Tente novamente.\n");
      }
      if (withPassword) {
        hidden = true;
        password = await requestPassword(async (message) => {
          process.stdout.write(message);
          const answer = await prompt.question("");
          process.stdout.write("\n");
          return answer;
        }, (message) => process.stdout.write(`${message}\n`));
      }
    } finally { prompt.close(); }
    return await provision(db, usernames, password);
  } finally { await pool.end(); }
}

export function runProvisionCommand(options: ProvisionOptions, provision: Provision) {
  provisionFromTerminal(options, provision).then(message => console.log(message)).catch((error: unknown) => {
    console.error(`Não foi possível configurar a conta. ${ownerProvisionErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
