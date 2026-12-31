export type TransactionSnapshot = { ids: Set<string>; scope: string; token: number };

/** Ids are ordered from newest to oldest. `limit` tells that the snapshot holds only the latest rows. */
export function addedTransactionIds(previous: TransactionSnapshot | null, current: TransactionSnapshot, limit = Infinity) {
  if (!previous || previous.scope !== current.scope || previous.token === current.token) return [];
  const ids = [...current.ids];
  // In a full list, a row after every known one is an older transaction that took the place of a removed one.
  const lastKnown = ids.findLastIndex(id => previous.ids.has(id));
  const end = previous.ids.size >= limit && lastKnown >= 0 ? lastKnown : ids.length;
  return ids.slice(0, end).filter(id => !previous.ids.has(id));
}
