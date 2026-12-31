import assert from "node:assert/strict";
import test from "node:test";
import { maskPersonalDocuments, pairReplacedPluggyMovements, type PluggyIdentity } from "./pluggy-identity.js";

const movement = (id: string, change: Partial<PluggyIdentity> = {}): PluggyIdentity => ({
  id, providerId: null, bookedOn: "2026-12-04", occurredOn: "2026-12-04", amountMinor: "-1200", description: "Café", ...change,
});
const pairs = (incoming: PluggyIdentity[], gone: PluggyIdentity[]) => [...pairReplacedPluggyMovements(incoming, gone)];

test("the institution ID survives a new Pluggy ID, even with another date or amount", () => {
  assert.deepEqual(pairs([movement("new", { providerId: "bank", bookedOn: "2026-12-20", occurredOn: null, amountMinor: "-1250" })], [movement("old", { providerId: "bank" })]), [["new", "old"]]);
  assert.deepEqual(pairs([movement("new", { providerId: "bank", amountMinor: "1200" })], [movement("old", { providerId: "bank" })]), [], "um estorno não substitui a compra");
});

test("without it, date, amount and description must match", () => {
  assert.deepEqual(pairs([movement("new", { description: " CAFÉ " })], [movement("old", { providerId: "bank" })]), [["new", "old"]]);
  assert.deepEqual(pairs([movement("new", { providerId: "bank-2" })], [movement("old", { providerId: "bank-1" })]), [], "dois IDs da instituição são duas compras");
  assert.deepEqual(pairs([movement("new", { providerId: "bank-2" })], [movement("other", { providerId: "bank-1" }), movement("old")]), [["new", "old"]]);
  for (const change of [{ amountMinor: "-1201" }, { occurredOn: "2026-12-05" }, { description: "Chá" }]) assert.deepEqual(pairs([movement("new", change)], [movement("old")]), []);
});

test("identical purchases are paired one to one", () => {
  assert.deepEqual(pairs([movement("a"), movement("b"), movement("c")], [movement("x"), movement("y")]), [["a", "x"], ["b", "y"]]);
});

test("a movement stored under another bank account must also keep its amount, date and description", () => {
  const old = movement("old", { providerId: "7", otherAccount: true });
  assert.deepEqual(pairs([movement("new", { providerId: "7", description: "CAFÉ" })], [old]), [["new", "old"]]);
  for (const change of [{ amountMinor: "-1300" }, { bookedOn: "2026-12-20", occurredOn: "2026-12-20" }, { description: "Mercado" }]) {
    assert.deepEqual(pairs([movement("new", { providerId: "7", ...change })], [old]), [], "outro banco pode usar o mesmo ID");
  }
});

test("a masked document never identifies a movement on its own", () => {
  const masked = { description: maskPersonalDocuments("PIX 123.456.789-01") };
  assert.deepEqual(pairs([movement("new", masked)], [movement("old", masked)]), []);
  assert.deepEqual(pairs([movement("new", { ...masked, providerId: "a" })], [movement("old", { ...masked, providerId: "a" })]), [["new", "old"]]);
});

test("a card movement stored by its bill posting date is still recognized", () => {
  const old = movement("old", { bookedOn: "2026-12-06", occurredOn: null });
  assert.deepEqual(pairs([movement("new", { billPostedOn: "2026-12-06" })], [old]), [["new", "old"]]);
  assert.deepEqual(pairs([movement("new", { billPostedOn: "2026-12-07" })], [old]), []);
});

test("documents are masked next to letters, and longer numbers are kept", () => {
  const texts = ["PIX CPF12345678901", "PIX_12345678901", "CNPJ12.345.678/0001-90", "Pedido 123456789012", "Nota 1234567890123456"];
  assert.deepEqual(texts.map(maskPersonalDocuments), ["PIX CPF[documento]", "PIX_[documento]", "CNPJ[documento]", "Pedido 123456789012", "Nota 1234567890123456"]);
});
