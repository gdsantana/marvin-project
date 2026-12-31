import type { PluggyReconciliationObservation, PluggySnapshotTransaction } from "@finance/contracts";

type MovementKind = PluggySnapshotTransaction["kind"];
type Candidate = PluggyReconciliationObservation["candidates"][number];
type MatchDetails = {
  merchant?: string | null;
  paymentMethod?: string | null;
  categoryId?: string | null;
};

export type LocalPluggyTransaction = MatchDetails & {
  id: string;
  accountId: string;
  amountMinor: string;
  occurredOn: string;
  occurredAt?: string | null;
  description: string;
  kind: MovementKind;
  active: boolean;
};

export type PluggyReconciliationInput = {
  accountId: string;
  transaction: PluggySnapshotTransaction & MatchDetails;
};

export type PluggyReconciliationSuggestion = {
  state: "unmatched" | "possible_duplicate" | "divergence" | "missing_local";
  candidates: Candidate[];
  recommendation: "likely_registered" | "review" | "possible_missing";
};

const simpleKinds = new Set<MovementKind>(["expense", "income", "credit_purchase"]);
const linkableKinds: MovementKind[] = ["expense", "income", "credit_purchase", "transfer", "refund"];

/** Entry kinds that can stand for a bank movement. A bill payment is a transfer in the ledger, and an installment never equals one entry. */
export function localKindsForPluggy(kind: MovementKind): MovementKind[] {
  if (kind === "unknown") return linkableKinds;
  if (kind === "statement_payment") return ["transfer"];
  return linkableKinds.includes(kind) ? [kind] : [];
}

/** The movement already happened, so it can be reconciled. */
export function isSettledPluggyMovement({ status }: Pick<PluggySnapshotTransaction, "status">) {
  return status === "posted" || status === "open_bill";
}
const millisPerDay = 86_400_000;

function sameText(left?: string | null, right?: string | null) {
  return Boolean(left && right && left.trim().toLowerCase() === right.trim().toLowerCase());
}

function compare(external: PluggyReconciliationInput, local: LocalPluggyTransaction): Candidate | null {
  const transaction = external.transaction;
  const referenceDay = transaction.occurredOn ?? transaction.bookedOn;
  if (!local.active || local.accountId !== external.accountId
    || !localKindsForPluggy(transaction.kind).includes(local.kind) || !referenceDay) return null;
  const externalAmount = BigInt(transaction.amountMinor);
  const localAmount = BigInt(local.amountMinor);
  if (externalAmount === 0n || localAmount === 0n || (externalAmount > 0n) !== (localAmount > 0n)) return null;
  const days = Math.abs(Date.parse(referenceDay) - Date.parse(local.occurredOn)) / millisPerDay;
  if (!Number.isFinite(days) || days > 3) return null;
  const exactAmount = externalAmount === localAmount;
  if (!simpleKinds.has(transaction.kind) && !exactAmount) return null;
  const sameMerchant = sameText(transaction.merchant, local.merchant);
  const sameDescription = sameText(transaction.description, local.description);
  if (!exactAmount && !sameMerchant && !sameDescription) return null;
  const reasons = ["Mesma conta e direção"];
  let score = 20;
  if (exactAmount) {
    score += 30;
    reasons.push("Valor exato");
  } else {
    reasons.push("Valores diferentes");
  }
  score += days === 0 ? 15 : days === 1 ? 8 : days === 2 ? 3 : 0;
  reasons.push(days === 0 ? "Mesmo dia" : `Datas com diferença de ${days} dia(s)`);
  if (transaction.occurredAt && local.occurredAt) {
    const minutes = Math.abs(Date.parse(transaction.occurredAt) - Date.parse(local.occurredAt)) / 60_000;
    const points = minutes <= 15 ? 15 : minutes <= 60 ? 12 : minutes <= 180 ? 8 : minutes <= 720 ? 3 : 0;
    if (points) {
      score += points;
      reasons.push("Horários próximos");
    }
  }
  if (sameMerchant || sameDescription) {
    score += sameMerchant ? 10 : 5;
    reasons.push(sameMerchant ? "Mesmo comerciante" : "Mesma descrição");
  }
  if (sameText(transaction.paymentMethod, local.paymentMethod)) {
    score += 5;
    reasons.push("Mesmo meio de pagamento");
  }
  if (transaction.categoryId && transaction.categoryId === local.categoryId) {
    score += 5;
    reasons.push("Mesma categoria");
  }
  return { transactionId: local.id, occurredOn: local.occurredOn, amountMinor: local.amountMinor, description: local.description, score, reasons };
}

export function suggestPluggyReconciliations(
  observations: readonly PluggyReconciliationInput[],
  localTransactions: readonly LocalPluggyTransaction[],
): PluggyReconciliationSuggestion[] {
  const localByDate = new Map<string, LocalPluggyTransaction[]>();
  for (const local of localTransactions) {
    if (!local.active) continue;
    const key = `${local.accountId}:${local.kind}:${local.occurredOn}`;
    const rows = localByDate.get(key) ?? [];
    rows.push(local);
    localByDate.set(key, rows);
  }
  const scoresByLocal = new Map<string, { index: number; score: number }[]>();
  const candidatesByObservation = observations.map((observation, index) => {
    const { accountId, transaction } = observation;
    const date = transaction.occurredOn ?? transaction.bookedOn;
    const kinds = localKindsForPluggy(transaction.kind);
    if (!kinds.length || !isSettledPluggyMovement(transaction) || !date) return [];
    const referenceTime = Date.parse(date);
    if (!Number.isFinite(referenceTime)) return [];
    const candidates = Array.from({ length: 7 }, (_, offset) => {
      const day = new Date(referenceTime + (offset - 3) * millisPerDay).toISOString().split("T")[0];
      return kinds.flatMap(kind => localByDate.get(`${accountId}:${kind}:${day}`) ?? []);
    }).flat().flatMap(transaction => {
      const candidate = compare(observation, transaction);
      if (!candidate) return [];
      const scores = scoresByLocal.get(candidate.transactionId) ?? [];
      scores.push({ index, score: candidate.score });
      scoresByLocal.set(candidate.transactionId, scores);
      return [candidate];
    });
    return candidates.sort((a, b) => b.score - a.score || a.transactionId.localeCompare(b.transactionId));
  });

  return observations.map(({ transaction }, index) => {
    const candidates = candidatesByObservation[index] ?? [];
    if (!simpleKinds.has(transaction.kind) && candidates.length) {
      return { state: "possible_duplicate", candidates, recommendation: "review" };
    }
    if (!simpleKinds.has(transaction.kind) || !isSettledPluggyMovement(transaction) || !(transaction.occurredOn ?? transaction.bookedOn)) {
      return { state: "unmatched", candidates, recommendation: "review" };
    }
    const best = candidates[0];
    if (!best) return { state: "missing_local", candidates, recommendation: "possible_missing" };
    const exact = BigInt(best.amountMinor) === BigInt(transaction.amountMinor);
    const anyExact = candidates.some(candidate => BigInt(candidate.amountMinor) === BigInt(transaction.amountMinor));
    const competitors = scoresByLocal.get(best.transactionId) ?? [];
    const likely = exact && best.score >= 90 && best.score - (candidates[1]?.score ?? 0) >= 10
      && competitors.every(other => other.index === index || best.score - other.score >= 10);
    return {
      state: anyExact ? "possible_duplicate" : "divergence",
      candidates,
      recommendation: likely ? "likely_registered" : "review",
    };
  });
}
