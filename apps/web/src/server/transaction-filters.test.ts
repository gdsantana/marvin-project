import assert from "node:assert/strict";
import { test } from "node:test";
import { filterTransactions, visibleTransactions } from "../components/transaction-list";
import type { TransactionOption } from "../components/workspace-types";

const rows: TransactionOption[] = [
  { id: "split", kind: "expense", description: "Mercado", occurredOn: "2026-10-20", entries: [{ id: "entry-bank", accountId: "bank", accountName: "Conta", accountType: "checking", amountMinor: "-15000", currency: "BRL" }], allocations: [{ categoryId: "food", categoryName: "Alimentação", categoryType: "expense", amountMinor: "10000" }, { categoryId: "home", categoryName: "Casa", categoryType: "expense", amountMinor: "5000" }] },
  { id: "transfer", kind: "transfer", description: "Entre contas", occurredOn: "2026-10-19", entries: [{ id: "entry-bank", accountId: "bank", accountName: "Conta", accountType: "checking", amountMinor: "-100", currency: "BRL" }, { id: "entry-other", accountId: "other", accountName: "Outra", accountType: "checking", amountMinor: "100", currency: "BRL" }] },
  { id: "income", kind: "income", description: "Salário", occurredOn: "2026-10-18" },
];

test("combines account, split category, kind and text filters", () => {
  assert.deepEqual(filterTransactions(rows, { accountId: "bank", categoryId: "home", filter: "expense", query: " MERCADO " }).map(row => row.id), ["split"]);
  assert.deepEqual(filterTransactions(rows, { accountId: "other" }).map(row => row.id), ["transfer"]);
  assert.deepEqual(filterTransactions(rows, { accountId: "other", categoryId: "food" }), []);
});

test("cleared filters preserve rows and optional fields are supported", () => {
  assert.deepEqual(filterTransactions(rows, {}), rows);
  assert.deepEqual(filterTransactions(rows, { filter: "income", query: "salário" }).map(row => row.id), ["income"]);
  assert.deepEqual(filterTransactions(rows, { query: "alimentação" }).map(row => row.id), ["split"]);
  assert.equal(rows.length, 3);
});


test("cancelled original and compensation are hidden by default and recoverable", () => {
  const cancelled = { ...rows[0]!, reversedByTransactionIds: ["compensation"] };
  const compensation = { ...rows[0]!, id: "compensation", kind: "adjustment" as const, reversalOfTransactionId: cancelled.id };
  const history = [cancelled, compensation, rows[1]!];
  assert.deepEqual(visibleTransactions(history), [rows[1]]);
  assert.deepEqual(visibleTransactions(history, true), history);
});

test("transactions are displayed newest first without changing the input", () => {
  const unsorted = [rows[2]!, rows[0]!, rows[1]!];
  assert.deepEqual(filterTransactions(unsorted, {}).map(row => row.id), ["split", "transfer", "income"]);
  assert.deepEqual(unsorted.map(row => row.id), ["income", "split", "transfer"]);
});


test("transactions on the same date retain the API creation-time order", () => {
  const sameDay = ["newest", "middle", "oldest"].map(id => ({ ...rows[0]!, id }));
  assert.deepEqual(filterTransactions(sameDay, {}).map(row => row.id), ["newest", "middle", "oldest"]);
});

test("transactions without a category can be filtered", () => {
  const loose = { ...rows[0]!, id: "loose", allocations: [{ categoryId: null, categoryName: null, categoryType: null, amountMinor: "-100" }] };
  assert.deepEqual(filterTransactions([...rows, loose], { categoryId: "none" }).map(row => row.id), ["loose"]);
});
