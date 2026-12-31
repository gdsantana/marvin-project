import assert from "node:assert/strict";
import { test } from "node:test";
import { compareWithBudgets } from "./performance-budgets.mts";

const budgets = { margin: { calls: { add: 1 }, sql: { percent: 15 } }, reference: { "tela /": { calls: 0, sql: 20 } } };

test("a count passes up to its margin and fails after it", () => {
  assert.deepEqual(compareWithBudgets({ "tela /": { calls: 1, sql: 23 } }, budgets), []);
  assert.deepEqual(compareWithBudgets({ "tela /": { calls: 2, sql: 24 } }, budgets), ["tela /: calls 2, limite 1 (referência 0)", "tela /: sql 24, limite 23 (referência 20)"]);
});

test("what stops being measured, or has no reference, fails", () => {
  assert.deepEqual(compareWithBudgets({}, budgets), ["tela /: não foi medida"]);
  assert.deepEqual(compareWithBudgets({ "tela /": { calls: 0 } }, budgets), ["tela /: sql não foi medido"]);
  assert.deepEqual(compareWithBudgets({ "tela /": { calls: 0, sql: 20 }, "tela /nova": { calls: 0 } }, budgets), ["tela /nova: sem referência"]);
});
