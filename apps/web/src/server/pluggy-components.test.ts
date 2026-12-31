import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pluggySettingsSchema, pluggySnapshotSchema } from "@finance/contracts";
import { summarizePluggyOverview } from "@finance/domain";
import { PluggyDashboard } from "../components/pluggy-dashboard";
import { PluggySettingsPanel } from "../components/pluggy-settings";

Object.assign(globalThis, { React });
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

test("Pluggy settings never fills the saved secret and hides the manual run until reconciliation is active", () => {
  type Props = ComponentProps<typeof PluggySettingsPanel>;
  const render = (connections: Props["connections"], change: Partial<Props> = {}, reconciliationEnabled = false) => renderToStaticMarkup(createElement(PluggySettingsPanel, {
    settings: pluggySettingsSchema.parse({
      clientId: id, configured: true, reconciliationEnabled, lastRunAt: null, fromOn: reconciliationEnabled ? from : null,
    }),
    connections,
    accounts: [],
    onSaveSettings: async () => {},
    onAddConnection: async () => {},
    onReplaceConnection: async () => {},
    onRemoveConnection: async () => {},
    onSaveLinks: async () => {},
    onRun: async () => ({ status: "succeeded" as const, lastRunAt: null, retrieved: 0, pending: 0 }),
    ...change,
  }));
  const html = render([{ ...connection, itemId: id, hasLinks: false, accounts: [{ externalAccountId: accountId, name: "Conta corrente", type: "bank", linkedAccountId: null, unreadable: [] }] }]);
  assert.match(html, /Salvar vínculos/);
  assert.doesNotMatch(render([]), /Salvar vínculos/, "sem conexão não há o que vincular");
  const secret = html.match(/<input\b[^>]*name="clientSecret"[^>]*>/)?.[0];
  assert.ok(secret);
  assert.match(secret, /type="password"/);
  assert.doesNotMatch(secret, /\svalue=/);
  assert.match(html, /Data de início/);
  assert.match(html, /Ativar conciliação/);
  assert.doesNotMatch(html, /Conferir agora/);

  const run = (markup: string) => [markup.match(/<button\b[^>]*>Conferir agora/)?.[0].includes('disabled=""'), /Vincule ao menos uma conta/.test(markup)];
  const offline = { ...connection, itemId: id, status: "unavailable" as const, accounts: [] };
  assert.deepEqual(run(render([{ ...offline, hasLinks: true }], {}, true)), [false, false], "uma falha da Pluggy não desfaz os vínculos");
  assert.deepEqual(run(render([], { connectionsError: true }, true)), [false, false]);
  assert.deepEqual(run(render([{ ...offline, hasLinks: false }], {}, true)), [true, true]);
  const unreadable = [{ id, bookedOn: "2026-12-04", description: "Compra no exterior" }, { id: accountId, bookedOn: null, description: null }];
  const listed = render([{ ...offline, status: "active", hasLinks: true, accounts: [{ externalAccountId: accountId, name: "Conta corrente", type: "bank", linkedAccountId: accountId, unreadable }] }]);
  assert.match(listed, /não conseguiu ler 2 movimentações[\s\S]*04\/12\/2026[\s\S]*Compra no exterior[\s\S]*Sem data/);
});

test("Pluggy dashboard renders exact amounts and missing balances without local links", () => {
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot }));
  assert.match(html, /21\/11\/2026[\s\S]*20\/12\/2026/);
  assert.match(html, /Cobertura parcial/);
  assert.match(html, /Saldo indisponível/);
  assert.match(html, /Pagamento de fatura · Pendente/);
  assert.match(html, /R\$\s1\.250,50/);
  assert.doesNotMatch(html, /href="\/entries|R\$\s0,00|Receitas identificadas|Despesas identificadas/);
});

test("Pluggy dashboard excludes financial details from expired or mismatched snapshots", () => {
  const expired = pluggySnapshotSchema.parse({ ...snapshot, connections: [{ ...connection, status: "expired" }] });
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot: expired }));
  assert.match(html, /Autorização expirada/);
  assert.doesNotMatch(html, /Pagamento sintético|Cartão sintético/);

  const previous = renderToStaticMarkup(createElement(PluggyDashboard, { from: "2026-12-01", to, snapshot }));
  assert.doesNotMatch(previous, /Pagamento sintético|Cartão sintético/);
});

test("Pluggy home shows the shared summary and charts for classified transactions", () => {
  const movement = snapshot.accounts[0]!.transactions[0]!;
  const data = pluggySnapshotSchema.parse({ ...snapshot, accounts: [{
    ...account,
    transactions: [
      { ...movement, kind: "statement_payment", status: "posted", amountMinor: "-100000000" },
      { ...movement, id: accountId, kind: "credit_purchase", status: "posted", category: "Streaming", amountMinor: "-1850" },
      { ...movement, id: "cde7653c-323c-4381-ab5b-dedc2d8472e7", kind: "income", status: "posted", amountMinor: "240000" },
      { ...movement, id: "cde7653c-323c-4381-ab5b-dedc2d8472e8", kind: "installment", status: "posted", amountMinor: "-1000" },
    ],
  }] });
  const overview = summarizePluggyOverview(data);
  const html = renderToStaticMarkup(createElement(PluggyDashboard, { from, to, snapshot: { ...data, overview } }));
  assert.match(html, /Resumo do período[\s\S]*Evolução diária/);
  assert.match(html, /Receitas[\s\S]*R\$\s2\.400,00/);
  assert.match(html, /Despesas[\s\S]*R\$\s28,50/);
  assert.match(html, /Gastos por categoria[\s\S]*Streaming[\s\S]*Sem categoria/);
  assert.deepEqual(overview.categories, [
    { name: "Streaming", expenseMinor: "1850" }, { name: null, expenseMinor: "1000" },
  ]);
});
