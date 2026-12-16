import type { DomainErrorCode } from "@finance/contracts";

export class DomainError extends Error {
  constructor(readonly code: DomainErrorCode, message: string, readonly details?: Record<string, unknown>) { super(message); this.name = "DomainError"; }
}
