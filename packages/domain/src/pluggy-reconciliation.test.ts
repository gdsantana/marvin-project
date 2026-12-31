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

test("data, horário e detalhes somam pontos por faixa e só acima de três dias descartam o candidato", () => {
  const plain = { ...local, occurredAt: null, merchant: null, description: "Outra", paymentMethod: null, categoryId: null };
  const at = (time: string) => ({ ...plain, occurredAt: `2026-01-01T${time}:00Z` });
  const base = 20 + 30 + 15; // Same account and direction, exact amount, same day.
  for (const [label, candidate, score] of [
    ["mesmo dia", plain, base], ["um dia", { ...plain, occurredOn: "2025-12-31" }, base - 7], ["dois dias", { ...plain, occurredOn: "2026-01-03" }, base - 12],
    ["três dias", { ...plain, occurredOn: "2026-01-04" }, base - 15], ["quatro dias", { ...plain, occurredOn: "2026-01-05" }, null],
    ["15 min", at("12:15"), base + 15], ["16 min", at("12:16"), base + 12], ["60 min", at("11:00"), base + 12], ["61 min", at("13:01"), base + 8],
    ["180 min", at("15:00"), base + 8], ["12 h", at("00:00"), base + 3], ["mais de 12 h", { ...plain, occurredAt: "2026-01-02T00:01:00Z" }, base],
    ["comerciante", { ...plain, merchant: " PADARIA " }, base + 10], ["descrição", { ...plain, description: "padaria" }, base + 5],
    ["meio de pagamento", { ...plain, paymentMethod: "debit" }, base + 5], ["categoria", { ...plain, categoryId: "bakery" }, base + 5],
    ["sentido oposto", { ...plain, amountMinor: "1000" }, null], ["valor diferente sem outro indício", { ...plain, amountMinor: "-999" }, null],
  ] as const) {
    const [result] = suggestPluggyReconciliations([external], [candidate]);
    assert.equal(result?.candidates[0]?.score ?? null, score, label);
    assert.equal(result?.state, score === null ? "missing_local" : "possible_duplicate", label);
  }
});

test("o candidato mais provável vem primeiro e um concorrente próximo impede a confirmação automática", () => {
  const near = { ...local, id: "a-proximo", occurredAt: null }, far = { ...local, id: "b-distante", occurredOn: "2026-01-04", occurredAt: null, merchant: null, description: "Outra" };
  const [ordered] = suggestPluggyReconciliations([external], [far, near, local]);
  assert.deepEqual(ordered?.candidates.map(row => row.transactionId), ["local", "a-proximo", "b-distante"]);
  assert.equal(ordered?.recommendation, "likely_registered");
  const rival = { ...local, id: "a-rival", occurredAt: "2026-01-01T12:30:00Z" };
  assert.equal(suggestPluggyReconciliations([external], [local, rival])[0]?.recommendation, "review");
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
