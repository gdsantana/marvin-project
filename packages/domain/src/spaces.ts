import type { SpaceRole } from "@finance/contracts";
import { DomainError } from "./domain-error.ts";

export const canWriteSpace = (role: SpaceRole) => role !== "viewer";

/** Unknown spaces and spaces without participation are indistinguishable to the caller. */
export const spaceForbidden = () => new DomainError("SPACE_FORBIDDEN", "Você não participa deste espaço financeiro.");
export const spaceReadOnly = () => new DomainError("SPACE_READ_ONLY", "Seu acesso a este espaço permite somente consultas.");

export function assertManagesSpace(role: SpaceRole | undefined): void {
  if (!role) throw spaceForbidden();
  if (role !== "owner") throw new DomainError("SPACE_FORBIDDEN", "Somente quem administra o espaço pode fazer esta alteração.");
}

/** The administrator removes anyone else; other participants may only leave. */
export function assertRemovesMember(actor: { userId: string; role: SpaceRole | undefined }, target: { userId: string; role: SpaceRole | undefined }): void {
  if (!actor.role) throw spaceForbidden();
  if (actor.userId !== target.userId) assertManagesSpace(actor.role);
  if (!target.role) throw new DomainError("NOT_FOUND", "Participante não encontrado.");
  if (target.role === "owner") throw new DomainError("CONFLICT", "Quem administra o espaço não pode sair dele.");
}
