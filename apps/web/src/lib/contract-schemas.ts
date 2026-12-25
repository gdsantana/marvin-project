import type { ZodType } from "zod";

type Contracts = typeof import("@finance/contracts");

/** Loaded on the first request, so opening a screen does not wait for the schemas. */
export const loadContracts = (): Promise<Contracts> => import("@finance/contracts");

/** Reads an answer and checks it against its schema. */
export async function readAnswer<T>(response: Response, schema: (contracts: Contracts) => ZodType<T>): Promise<T> {
  const [contracts, body] = await Promise.all([loadContracts(), response.json() as Promise<unknown>]);
  return schema(contracts).parse(body);
}
