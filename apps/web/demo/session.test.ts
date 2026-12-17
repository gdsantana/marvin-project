import assert from "node:assert/strict";
import test from "node:test";
import { statementsResponseSchema, transactionsResponseSchema } from "@finance/contracts";
import { createDemo } from "./session";

const date = new Date("2026-12-14T15:00:00Z");
const period = "?from=2026-12-01&to=2026-12-31";

test("Hermes e painel compartilham dados apenas dentro da mesma demonstração", async () => {
  const { ask, client } = await createDemo(date);
  const other = await createDemo(date);
  let updates = 0;
  const unsubscribe = client.subscribe(() => updates++);
  const before = await ask("food", "before");
  assert.match(before.text, /842,50/);
  await Promise.all([ask("supermarket", "purchase"), ask("supermarket", "purchase")]);
  assert.ok(updates > 0);
  unsubscribe();
  assert.match((await ask("food", "after")).text, /992,50/);
  assert.deepEqual(await other.ask("food", "other"), before);
  const history = transactionsResponseSchema.parse(await (await client.request("/api/v1/transactions" + period)).json());
  assert.ok(history.ok);
  assert.equal(history.data[0]?.description, "Supermercado");
  assert.equal(history.data[0]?.source, "hermes");
  assert.match((await ask("summary", "summary")).text, /4\.904,80/);
});

test("as seis parcelas do Hermes aparecem nas faturas, inclusive no próximo ano", async () => {
  const { ask, client } = await createDemo(date);
  assert.match((await ask("bill", "before")).text, /275,90/);
  await ask("installments", "purchase");
  assert.match((await ask("bill", "after")).text, /475,90/);
  const bills = statementsResponseSchema.parse(await (await client.request("/api/v1/statements?from=2026-12-01&to=2027-06-30")).json());
  assert.ok(bills.ok);
  const installments = bills.data.flatMap(bill => bill.items).filter(item => item.amountMinor === "20000");
  assert.equal(installments.length, 6);
});

test("a interface valida escritas e o agente lê as alterações feitas pela interface", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2028-02-29T12:00:00Z") });
  const { client, ask } = await createDemo();
  const accounts = (await (await client.request("/api/v1/accounts")).json()).data;
  const categories = (await (await client.request("/api/v1/categories")).json()).data;
  const accountId = accounts.find((a: { type: string }) => a.type === "checking").id;
  const categoryId = categories.find((c: { name: string }) => c.name === "Alimentação").id;
  const body = { description: "Café", occurredOn: "2028-02-29", accountId, amountMinor: "750", paymentMethod: "pix", allocations: [{ categoryId, amountMinor: "750" }] };
  const post = { method: "POST", body: JSON.stringify(body) };
  assert.equal((await client.request("/api/v1/transactions/expense", post)).status, 400);
  const preview = await client.request("/api/v1/transactions/preview", { ...post, body: JSON.stringify({ ...body, operation: "expense" }) });
  assert.ok(preview.ok);
  assert.match((await ask("food", "before")).text, /842,50/);
  const expense = await client.request("/api/v1/transactions/expense", { ...post, headers: { "idempotency-key": "coffee" } });
  assert.equal(expense.status, 201);
  assert.match((await ask("food", "after")).text, /850,00/);
  assert.equal((await client.request("/api/auth/login", post)).status, 404);
  assert.equal((await client.request("https://example.invalid/api/v1/accounts")).status, 404);
});

test("composição local exige nova versão após alterações concorrentes", async () => {
  const { client } = await createDemo(date);
  const load = async () => (await (await client.request("/api/v1/reports/summary" + period)).json()).data.investments;
  const before = await load();
  const { accountId, referenceOn } = before.accounts[0];
  let updates = 0;
  const unsubscribe = client.subscribe(() => updates++);
  const move = (key: string, expectedPositionId: string | null) => client.request("/api/v1/investments/positions/reclassify", {
    method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify({ accountId, referenceOn, expectedPositionId,
      category: "fixed_income", fromPurpose: "strategic", toPurpose: "reserve", amountMinor: "10000" }),
  });
  assert.equal(before.portfolio.reserve.amountMinor, "900000");
  assert.ok(before.reserve.coverageHundredths);
  const positionId = before.accounts[0].positionId;
  const results = await Promise.all([move("first", positionId), move("second", positionId)]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(updates, 1);
  const updated = await load();
  assert.equal(updated.portfolio.reserve.amountMinor, "910000");
  assert.equal((await move("reviewed", updated.accounts[0].positionId)).status, 201);
  unsubscribe();
  const after = await load();
  assert.equal(after.portfolio.reserve.amountMinor, "920000");
  assert.equal(after.knownFinancialWealthMinor, before.knownFinancialWealthMinor);
});
