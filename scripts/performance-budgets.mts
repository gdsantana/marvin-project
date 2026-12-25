/** Name of a screen, route or tool → its counts. */
export type Measures = Record<string, Record<string, number>>;
/** The limit of a count is its reference plus `add`, or plus `percent` rounded up. */
export type Budgets = { margin: Record<string, { add?: number; percent?: number }>; reference: Measures };

const limitOf = (reference: number, { add = 0, percent = 0 }: { add?: number; percent?: number }) => Math.max(reference + add, Math.ceil(reference * (100 + percent) / 100));

export function compareWithBudgets(measured: Measures, { margin, reference }: Budgets) {
  const failures: string[] = [];
  for (const name of new Set([...Object.keys(reference), ...Object.keys(measured)])) {
    // Missing on either side means that something stopped being measured, or that a new one has no limit yet.
    if (!measured[name]) { failures.push(`${name}: não foi medida`); continue; }
    if (!reference[name]) { failures.push(`${name}: sem referência`); continue; }
    for (const [key, expected] of Object.entries(reference[name])) {
      const value = measured[name][key], limit = limitOf(expected, margin[key] ?? {});
      if (value === undefined) failures.push(`${name}: ${key} não foi medido`);
      else if (value > limit) failures.push(`${name}: ${key} ${value}, limite ${limit} (referência ${expected})`);
    }
  }
  return failures;
}
