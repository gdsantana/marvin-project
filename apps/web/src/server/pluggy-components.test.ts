import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pluggySettingsSchema, pluggySnapshotSchema } from "@finance/contracts";
import { PluggyDashboard } from "../components/pluggy-dashboard";
import { PluggySettingsPanel } from "../components/pluggy-settings";

const from = "2026-11-21";
const to = "2026-12-20";
const collectedAt = "2026-12-05T09:15:00Z";
const id = "cde7653c-323c-4381-ab5b-dedc2d8472e5";
const accountId = "cde7653c-323c-4381-ab5b-dedc2d8472e6";
const connection = { id, name: "Conexão sintética", status: "active", lastCollectedAt: collectedAt } as const;
const account = {
  connectionId: id,
  externalAccountId: accountId,
  name: "Cartão sintético",
  type: "credit_card",
  currency: "BRL",
  balanceMinor: null,
  collectedAt,
  coverage: "partial",
  transactions: [{
    id, bookedOn: "2026-12-04", occurredOn: null, occurredAt: null,
    description: "Pagamento sintético", amountMinor: "125050", kind: "statement_payment", status: "pending",
  }],
} as const;
const snapshot = pluggySnapshotSchema.parse({
  from, to, source: "pluggy", generatedAt: collectedAt, coverage: "partial", accounts: [account], connections: [connection],
});

test("Pluggy settings leaves the password blank and requires a baseline to activate", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(PluggySettingsPanel, {
    settings: pluggySettingsSchema.parse({
      clientId: id, configured: true, reconciliationEnabled: false, lastRunAt: null, fromOn: null,
    }),
    connections: [],
    accounts: [],
    onSaveSettings: async () => {},
    onAddConnection: async () => {},
    onLinkAccount: async () => {},
    onRun: async () => ({ status: "succeeded" as const, lastRunAt: null, retrieved: 0, pending: 0 }),
  }));
  const secret = html.match(/<input\b[^>]*name="clientSecret"[^>]*>/)?.[0];
  assert.ok(secret);
  assert.match(secret, /type="password"/);
  assert.doesNotMatch(secret, /\svalue=/);
  assert.match(html, /method="post"/);
  assert.match(html, /Data de início/);
  assert.match(html, /Ativar conciliação/);
  assert.doesNotMatch(html, /Conferir agora/);
});

test("Pluggy dashboard renders exact amounts and missing balances without local links", () => {
  Object.assign(globalThis, { React });
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot }));
  assert.match(html, /Extrato Pluggy/);
  assert.match(html, /21\/11\/2026[\s\S]*20\/12\/2026/);
  assert.match(html, /Cobertura parcial/);
  assert.match(html, /Saldo indisponível/);
  assert.match(html, /Pagamento de fatura · Pendente/);
  assert.match(html, /R\$\s1\.250,50/);
  assert.doesNotMatch(html, /href="\/entries|R\$\s0,00|Receitas identificadas|Despesas identificadas/);
});

test("Pluggy dashboard excludes financial details from expired or mismatched snapshots", () => {
  Object.assign(globalThis, { React });
  const expired = pluggySnapshotSchema.parse({ ...snapshot, connections: [{ ...connection, status: "expired" }] });
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot: expired }));
  assert.match(html, /Autorização expirada/);
  assert.doesNotMatch(html, /Pagamento sintético|Cartão sintético/);

  const previous = renderToStaticMarkup(createElement(PluggyDashboard, { from: "2026-12-01", to, snapshot }));
  assert.doesNotMatch(previous, /Pagamento sintético|Cartão sintético/);
});

test("Pluggy totals include only posted classified income and expenses", () => {
  Object.assign(globalThis, { React });
  const movement = snapshot.accounts[0]!.transactions[0]!;
  const classified = pluggySnapshotSchema.parse({ ...snapshot, accounts: [{
    ...account,
    transactions: [
      { ...movement, kind: "statement_payment", status: "posted", amountMinor: "-100000000" },
      { ...movement, id: accountId, kind: "credit_purchase", status: "posted", amountMinor: "-1850" },
      { ...movement, id: "cde7653c-323c-4381-ab5b-dedc2d8472e7", kind: "income", status: "posted", amountMinor: "240000" },
    ],
  }] });
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot: classified }));
  assert.match(html, /Receitas identificadas[\s\S]*R\$\s2\.400,00/);
  assert.match(html, /Despesas identificadas[\s\S]*R\$\s18,50/);
  assert.doesNotMatch(html, /Despesas identificadas[^<]*<\/dt><dd[^>]*>R\$\s1\.000/);
});
