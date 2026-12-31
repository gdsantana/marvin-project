import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { financialResetTables } from "./clean.js";
import { createDatabase, type Database } from "./client.js";
import { DatabaseRoleError, requireMigrationDatabaseUrl } from "./database-roles.js";

type WipeTarget = { database: string; role: string; server: string | null; port: number | null };

export async function wipeFinancialData(db: Database, confirm: (target: WipeTarget) => Promise<boolean>) {
  return db.transaction(async transaction => {
    await transaction.execute(sql`SET LOCAL search_path TO pg_catalog, public, pg_temp`);
    const { rows: [target] } = await transaction.execute<WipeTarget>(sql`
      SELECT current_database() AS database, current_user AS role,
             host(inet_server_addr()) AS server, inet_server_port() AS port`);
    if (target?.role !== "marvin_migrator") {
      throw new DatabaseRoleError("Use a conexão operacional da role marvin_migrator.");
    }
    if (!await confirm(target)) return false;

    await transaction.execute(sql`SET LOCAL lock_timeout = '5s'`);
    await transaction.execute(sql`TRUNCATE TABLE ${financialResetTables} RESTRICT`);
    await transaction.execute(sql`UPDATE pluggy_connections SET lease_token = NULL, lease_expires_at = NULL`);
    return true;
  });
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new DatabaseRoleError("Execute db:wipe em um terminal interativo.");
  }
  const { db, pool } = createDatabase(requireMigrationDatabaseUrl(), { connectionTimeoutMillis: 5000 });
  try {
    const wiped = await wipeFinancialData(db, async ({ database, server, port }) => {
      const target = server ? `${server} (porta ${port})` : "socket local";
      console.log(`Base ${JSON.stringify(database)} em ${target}.`);
      console.log("A limpeza vale para todos os espaços financeiros. Ela apaga contas, cartões, instituições, lançamentos, faturas, parcelas, previsões, histórico do Hermes e todas as versões das posições de investimento. Também remove os vínculos e as conferências da Pluggy.");
      console.log("A limpeza preserva login, espaços, participantes, categorias, configuração e conexões da Pluggy.");
      console.log("Prossiga após pausar as gravações e verificar o backup.");
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answers = prompt[Symbol.asyncIterator]();
        prompt.setPrompt(`Digite APAGAR ${database} para confirmar: `);
        prompt.prompt();
        const answer = await answers.next();
        return !answer.done && answer.value === `APAGAR ${database}`;
      } finally {
        prompt.close();
      }
    });
    if (!wiped) {
      console.error("Limpeza cancelada.");
      process.exitCode = 1;
      return;
    }
    console.log("Limpeza concluída. Cadastre as contas e os cartões para voltar a registrar lançamentos.");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error: unknown) => {
  console.error(error instanceof DatabaseRoleError ? error.message : "Falha na limpeza. Confira a conexão, as permissões, o schema e o estado do banco antes de tentar novamente.");
  process.exitCode = 1;
});
