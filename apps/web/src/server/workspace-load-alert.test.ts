import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceLoadAlert, type LoadError } from "../components/workspace-load-alert";

function render(errors: LoadError[], stale = false) {
  Object.assign(globalThis, { React });
  const resources = ["os dados", "os gráficos", "o relatório"].map((label, index) => ({ label, error: errors[index] ?? null, stale }));
  return renderToStaticMarkup(createElement(WorkspaceLoadAlert, { resources, onRetry() {} }));
}

test("falhas simultâneas exibem um aviso de dados antigos e uma única ação", () => {
  const html = render(["failed", "failed", "failed"], true);
  assert.equal(html.match(/role="alert"/g)?.length, 1);
  assert.equal(html.match(/Tentar novamente/g)?.length, 1);
  assert.match(html, /atualizar os dados/);
  assert.match(html, /desatualizados/);
});

test("falha inicial identifica o recurso e desaparece após recuperação", () => {
  const html = render([null, "failed"]);
  assert.match(html, /carregar os gráficos/);
  assert.doesNotMatch(html, /desatualizados/);
  assert.equal(render([]), "");
});

test("acesso negado só oferece nova tentativa se outra consulta falhar", () => {
  const denied = render([null, "forbidden", "forbidden"]);
  assert.match(denied, /permissão para consultar os gráficos e o relatório/);
  assert.doesNotMatch(denied, /Tentar novamente/);
  const mixed = render(["failed", null, "forbidden"]);
  assert.match(mixed, /permissão para consultar o relatório/);
  assert.match(mixed, /Tentar novamente/);
});
