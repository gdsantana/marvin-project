import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

test("exports the fictitious investment seed without accessing a database", () => {
  const seed = fileURLToPath(new URL("./seed.ts", import.meta.url));
  const output = execFileSync(process.execPath, ["--import", "tsx", seed, "--investments-json"], {
    env: { NODE_ENV: "production" },
    encoding: "utf8",
  });
  const { currency, openingHoldings } = JSON.parse(output) as {
    currency: string;
    openingHoldings: Array<{ symbol?: string; assetType: string; amountMinor: string }>;
  };

  assert.equal(currency, "BRL");
  assert.deepEqual(openingHoldings.map(holding => holding.symbol ?? holding.assetType), [
    "BBAS3", "ITUB4", "VALE3", "TRFX11", "MRFX11", "government_bond", "government_bond", "cdb", "cdb", "BTC",
  ]);
  for (const { amountMinor } of openingHoldings) assert.match(amountMinor, /^[1-9][0-9]*$/);
});
