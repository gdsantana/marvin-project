/**
 * Answers the combined reads from the mocked individual routes, requested by the page itself,
 * so the per-route mocks, overrides and waits of each script keep working.
 * Call it after the general interception: the most recent route is matched first.
 */
async function interceptCombinedRoutes(context) {
  const combine = async (route, paths, shape) => {
    try {
      const responses = await route.request().frame().evaluate(items => Promise.all(items.map(async path => {
        const response = await fetch(`/api/v1/${path}`, { cache: "no-store" });
        return { status: response.status, body: await response.json().catch(() => null) };
      })), paths);
      const failure = responses.find(response => response.status >= 400);
      if (failure) return await route.fulfill({ status: failure.status, json: failure.body });
      return await route.fulfill({ json: { ok: true, data: shape(responses.map(response => response.body.data)) } });
    } catch { return route.abort().catch(() => undefined); } // The page left before the answer.
  };
  await context.route("**/api/v1/workspace?*", async route => {
    const query = new URL(route.request().url()).searchParams;
    const from = query.get("from"), to = query.get("to");
    const listed = query.get("includeTransactions") === "true" || query.has("latestTransactions");
    await combine(route, [
      "accounts", "categories", "institutions", `transactions?from=${from}&to=${to}`,
      `statements?from=${from}&to=${query.get("statementsTo") ?? to}&includePending=true&includeOpeningDebtTargets=true`,
      `expense-forecasts?from=${from}&to=${to}&includePending=true`,
    ], ([accounts, categories, institutions, transactions, statements, forecasts]) =>
      ({ accounts, categories, institutions, transactions: listed ? transactions : [], statements, forecasts }));
  });
  await context.route("**/api/v1/reports/dashboard?*", async route => {
    const query = new URL(route.request().url()).searchParams;
    const period = `from=${query.get("from")}&to=${query.get("to")}`;
    await combine(route, [
      `reports/summary?${period}`, `reports/categories?${period}`, `reports/monthly-series?from=${query.get("seriesFrom")}&to=${query.get("to")}`,
    ], ([summary, categories, series]) => ({ summary, categories, series }));
  });
  await context.route("**/api/v1/reports/details?*", async route => {
    const query = new URL(route.request().url()).searchParams;
    const from = query.get("from"), to = query.get("to"), before = `from=${query.get("previousFrom")}&to=${query.get("previousTo")}`;
    const comparing = query.has("previousFrom");
    await combine(route, [
      `reports/trends?from=${query.get("trendsFrom")}&to=${to}`, `reports/daily-spending?from=${from}&to=${to}`,
      ...(comparing ? [`reports/categories?${before}`, `reports/daily-spending?${before}`] : []),
    ], ([trends, days, categories, previousDays]) => ({ trends, days, previous: comparing ? { categories, days: previousDays } : null }));
  });
}

module.exports = { interceptCombinedRoutes };
