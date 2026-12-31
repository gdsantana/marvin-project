import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TransactionList } from "../components/transaction-list";

test("a list that failed to load is not reported as empty, even with a category filter", () => {
  Object.assign(globalThis, { React });
  const render = (unavailable: boolean) => renderToStaticMarkup(createElement(TransactionList, { rows: [], initialCategoryId: "category", unavailable }));
  assert.match(render(false), /0 transações/);
  assert.match(render(false), /Categoria sem lançamentos/);
  const failed = render(true);
  assert.match(failed, /Lançamentos indisponíveis/);
  assert.match(failed, /Não foi possível carregar os lançamentos/);
  assert.doesNotMatch(failed, /0 transações|Categoria sem lançamentos|aparecerão aqui depois|corresponde aos filtros/);
});
