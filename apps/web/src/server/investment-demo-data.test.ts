import assert from "node:assert/strict";
import { test } from "node:test";
import { investmentDemo } from "../components/investment-demo-data";
import { investmentFixture } from "../../../../fixtures/investment-portfolio";

test("the demo allocation includes every seed holding once with exact BRL subtotals", () => {
  assert.equal(investmentDemo.currency, "BRL");
  const holdings = investmentDemo.classes.flatMap(group => group.holdings);
  assert.deepEqual(new Set(holdings.map(({ name, amountMinor }) => `${name}:${amountMinor}`)), new Set(investmentFixture.openingHoldings.map(({ name, amountMinor }) => `${name}:${amountMinor}`)));
  assert.equal(holdings.length, investmentFixture.openingHoldings.length);
  assert.deepEqual(investmentDemo.classes.map(({ amountMinor, share }) => [amountMinor, share]), [
    ["1090000", "58,6%"], ["475000", "25,5%"], ["210000", "11,3%"], ["85000", "4,6%"],
  ]);
  assert.equal(investmentDemo.classes.reduce((sum, group) => sum + BigInt(group.amountMinor), 0n), 1860000n);
});

test("each holding's share uses its own class as denominator", () => {
  assert.deepEqual(investmentDemo.classes.map(group => group.holdings.map(holding => holding.share)), [
    ["32,1%", "22%", "27,5%", "18,3%"], ["26,3%", "40%", "33,7%"], ["57,1%", "42,9%"], ["100%"],
  ]);
});
