import assert from "node:assert/strict";
import test from "node:test";
import { pluggyAgentProposalSchema, pluggyReviewDecisionSchema, pluggySettingsPatchSchema, pluggySettingsSchema, pluggySnapshotSchema } from "@finance/contracts";

const id = "cde7653c-323c-4381-ab5b-dedc2d8472e5";

test("Pluggy settings separate credential replacement from reads", () => {
  const settings = { clientId: null, configured: false, reconciliationEnabled: false, fromOn: null, lastRunAt: null };
  assert.equal(pluggySettingsSchema.safeParse(settings).success, true);
  assert.equal(pluggySettingsSchema.safeParse({ ...settings, clientSecret: "example" }).success, false);
  assert.equal(pluggySettingsPatchSchema.safeParse({ reconciliationEnabled: false }).success, true);
  assert.equal(pluggySettingsPatchSchema.safeParse({ clientSecret: " " }).success, false);
});

test("Pluggy agent proposals carry context without granting approval", () => {
  const proposal = { observationId: id, observationVersion: 1, context: "Possível compra existente" };
  assert.equal(pluggyAgentProposalSchema.safeParse(proposal).success, true);
  assert.equal(pluggyAgentProposalSchema.safeParse({ ...proposal, previewId: id }).success, false);
  assert.equal(pluggyReviewDecisionSchema.safeParse({ previewId: id }).success, true);
  assert.equal(pluggyReviewDecisionSchema.safeParse({ previewId: id, approved: true }).success, false);
});

test("Pluggy dashboard can report unavailable coverage without zero balances", () => {
  const snapshot = {
    source: "pluggy",
    from: "2026-11-01",
    to: "2026-11-30",
    generatedAt: "2026-12-05T07:00:00Z",
    coverage: "partial",
    connections: [],
    accounts: [{
      connectionId: id,
      externalAccountId: id,
      name: "Conta sintética",
      type: "bank",
      currency: "BRL",
      balanceMinor: null,
      collectedAt: null,
      coverage: "unavailable",
      transactions: [],
    }],
  };
  assert.equal(pluggySnapshotSchema.safeParse(snapshot).success, true);
  assert.equal(pluggySnapshotSchema.safeParse({ ...snapshot, to: "2026-10-31" }).success, false);
});
