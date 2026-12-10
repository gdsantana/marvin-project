import test from "node:test";
import assert from "node:assert/strict";
import { suggestPluggyReconciliations, type LocalPluggyTransaction, type PluggyReconciliationInput } from "./pluggy-reconciliation.js";

const external: PluggyReconciliationInput = {
  accountId: "account",
  transaction: {
    id: "external", bookedOn: "2026-01-02", occurredOn: "2026-01-01", occurredAt: "2026-01-01T09:00:00-03:00",
    amountMinor: "-1000", kind: "expense", status: "posted", description: "Padaria", merchant: "Padaria",
    paymentMethod: "debit", categoryId: "bakery",
  },
};

const local: LocalPluggyTransaction = {
  id: "local", accountId: "account", amountMinor: "-1000", occurredOn: "2026-01-01",
  occurredAt: "2026-01-01T12:02:00Z", description: "Padaria", kind: "expense", active: true, merchant: "Padaria",
  paymentMethod: "debit", categoryId: "bakery",
};

test("reconhecimento usa centavos, data econômica e hora confiável", () => {
  const [result] = suggestPluggyReconciliations([external], [local, { ...local, id: "revertida", active: false }]);
  assert.equal(result?.recommendation, "likely_registered");
  assert.equal(result?.candidates.length, 1);
  assert.equal(result?.candidates[0]?.score, 100);
  const [dayOnly] = suggestPluggyReconciliations([external], [{ ...local, occurredAt: null }]);
  assert.equal(dayOnly?.candidates[0]?.score, 85);
  assert.equal(dayOnly?.recommendation, "review");
});

test("duas observações equivalentes disputam o mesmo candidato e pedem revisão", () => {
  const next = { ...external, transaction: { ...external.transaction, id: "outra" } };
  assert.deepEqual(suggestPluggyReconciliations([external, next], [local]).map(row => row.recommendation), ["review", "review"]);
});

test("divergências, pagamentos pendentes e contas distintas protegem o fluxo", () => {
  const [divergence] = suggestPluggyReconciliations([external], [{ ...local, amountMinor: "-1050" }]);
  assert.equal(divergence?.state, "divergence");
  const pending = { ...external, transaction: { ...external.transaction, status: "pending" as const } };
  const payment = { ...external, transaction: { ...external.transaction, kind: "statement_payment" as const } };
  assert.deepEqual(suggestPluggyReconciliations([pending, payment], [local]).map(row => row.recommendation), ["review", "review"]);
  const [otherAccount] = suggestPluggyReconciliations([external], [{ ...local, accountId: "outra" }]);
  assert.equal(otherAccount?.state, "missing_local");
});

test("movimento sem classificação pode sugerir vínculo por valor exato e data", () => {
  const observation = { ...external, transaction: { ...external.transaction, kind: "unknown" as const } };
  const [result] = suggestPluggyReconciliations([observation], [local, { ...local, id: "outro", amountMinor: "-1050" }]);
  assert.equal(result?.state, "possible_duplicate");
  assert.equal(result?.recommendation, "review");
  assert.deepEqual(result?.candidates.map(row => row.transactionId), [local.id]);
});
