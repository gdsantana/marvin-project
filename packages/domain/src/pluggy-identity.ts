export type PluggyIdentity = {
  id: string;
  providerId: string | null;
  bookedOn: string | null;
  occurredOn: string | null;
  amountMinor: string;
  description: string;
  /** Card only: the bill posting date, which older versions stored as `bookedOn`. */
  billPostedOn?: string | null;
  /** Stored under another bank account, so its institution ID may belong to another bank. */
  otherAccount?: boolean;
};

const documentMark = "[documento]";
const personalDocument = /(?<!\d)(?:\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})(?!\d)/g;

/** Replaces CPF and CNPJ, even when they are glued to a word. */
export function maskPersonalDocuments(text: string) {
  return text.replace(personalDocument, documentMark);
}

function sameText(text: string) {
  return maskPersonalDocuments(text).trim().toLowerCase().replace(/\s+/g, " ");
}

function evidenceKey({ amountMinor, description }: PluggyIdentity, date: string | null) {
  // Two people can hide behind the same mask, so a masked description identifies nothing.
  if (description.includes(documentMark)) return null;
  return JSON.stringify([date, amountMinor, sameText(description)]);
}

function compatible(row: PluggyIdentity, stored: PluggyIdentity) {
  if (row.providerId && stored.providerId && row.providerId !== stored.providerId) return false;
  if (!stored.otherAccount) return true;
  return row.amountMinor === stored.amountMinor && sameText(row.description) === sameText(stored.description)
    && [stored.occurredOn, stored.bookedOn].some(date => date && [row.occurredOn, row.bookedOn, row.billPostedOn].includes(date));
}

/**
 * Pairs movements that came back under another Pluggy ID with the ones already stored, and returns incoming ID → stored ID.
 * It happens around a card bill closing and whenever a connection is authorized again. The institution's own ID wins. Without
 * it on either side, date, amount and description must all match. Two different institution IDs are never the same movement, and one
 * stored under another bank account must also keep its amount, date and description. Identical movements are paired one to one, so a real second purchase stays new.
 * `gone` must hold only stored movements that the bank no longer returns under their stored ID.
 */
export function pairReplacedPluggyMovements(incoming: readonly PluggyIdentity[], gone: readonly PluggyIdentity[]): Map<string, string> {
  const pairs = new Map<string, string>();
  const used = new Set<string>();
  const pair = (keyOf: (row: PluggyIdentity) => string | null, storedKeyOf = keyOf) => {
    const available = new Map<string, PluggyIdentity[]>();
    for (const row of gone) {
      const key = used.has(row.id) ? null : storedKeyOf(row);
      if (key !== null) available.set(key, [...available.get(key) ?? [], row]);
    }
    for (const row of incoming) {
      const key = pairs.has(row.id) ? null : keyOf(row);
      const candidates = key === null ? undefined : available.get(key);
      const index = candidates?.findIndex(stored => compatible(row, stored)) ?? -1;
      if (!candidates || index < 0) continue;
      const [match] = candidates.splice(index, 1);
      if (!match) continue;
      pairs.set(row.id, match.id);
      used.add(match.id);
    }
  };
  pair(row => row.providerId && JSON.stringify([row.providerId, row.amountMinor.startsWith("-")]));
  pair(row => evidenceKey(row, row.occurredOn ?? row.bookedOn));
  pair(row => row.billPostedOn ? evidenceKey(row, row.billPostedOn) : null, row => row.occurredOn ? null : evidenceKey(row, row.bookedOn));
  return pairs;
}
