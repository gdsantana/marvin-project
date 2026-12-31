import { z } from "zod";
import { investmentCategories } from "./panel.ts";
import { dateSchema, derivedMinorAmountSchema, idSchema, minorAmountSchema, positiveMinorAmountSchema } from "./primitives.ts";

export const investmentCategorySchema = z.enum(investmentCategories);
const uuid = idSchema.toLowerCase();
const label = z.string().trim().min(1).max(160);
const nonnegative = z.union([positiveMinorAmountSchema, z.literal("0")]);
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,17})(?:\.\d{1,8})?$/).refine(value => /[1-9]/.test(value));
const rate = z.string().regex(/^-?(?:0|[1-9]\d{0,5})(?:\.\d{1,8})?$/);
const purpose = z.enum(["strategic", "reserve"]);
export const assetInputSchema = z.object({
  name: label, category: investmentCategorySchema, type: label, issuerId: uuid.optional(), code: label.optional(),
  series: label.optional(), coupon: label.optional(),
}).strict();
export const assetSchema = assetInputSchema.extend({ id: uuid });
export const assetCatalogSchema = z.array(assetSchema);
export type InvestmentAsset = z.infer<typeof assetSchema>;
export const termsSchema = z.object({
  mode: z.enum(["fixed", "cdi_percent", "cdi_plus", "ipca_plus"]), rate,
  startsOn: dateSchema, maturityOn: dateSchema, convention: label, payments: label,
  lockUntil: dateSchema.optional(), contract: z.string().trim().min(1).max(500).optional(),
  fixedReturnMinor: nonnegative.optional(), projection: z.object({
    amountMinor: minorAmountSchema, on: dateSchema, source: label, assumptions: label,
  }).strict().optional(),
}).strict();
const acquisition = z.object({
  basePositionId: uuid.optional(), assetId: uuid, purpose, contractedOn: dateSchema, quantity: decimal,
  amountMinor: positiveMinorAmountSchema, unitPrice: decimal.optional(), feeMinor: nonnegative,
  liquidity: label, immediate: z.boolean(), terms: termsSchema.optional(),
}).strict();
const charges = { grossMinor: nonnegative, feeMinor: nonnegative, taxMinor: nonnegative, tradedOn: dateSchema };
export const lotActionSchema = z.discriminatedUnion("kind", [
  acquisition.extend({ kind: z.literal("buy"), bankId: uuid.optional(), transferId: uuid.optional(), valueMinor: nonnegative.optional() }),
  acquisition.extend({ kind: z.literal("opening"), reconcileDebitMinor: positiveMinorAmountSchema.optional(), valueMinor: positiveMinorAmountSchema }),
  z.object({ kind: z.literal("valuation"), lotId: uuid, basis: z.enum(["manual", "market", "curve"]),
    valueMinor: nonnegative.optional(), unitPrice: decimal.optional(), rate: rate.optional(),
    useForWealth: z.boolean(), net: z.boolean(), executable: z.boolean(), observedAt: z.iso.datetime({ offset: true }).optional(),
  }).strict(),
  z.object({ kind: z.literal("reclassify"), lotId: uuid, quantity: decimal, purpose }).strict(),
  z.object({ kind: z.literal("payment"), lotId: uuid, ...charges, principalMinor: nonnegative, balanceAfterMinor: nonnegative }).strict(),
  z.object({ kind: z.literal("terms"), lotId: uuid, terms: termsSchema, liquidity: label, immediate: z.boolean(), reason: label }).strict(),
  z.object({ kind: z.literal("exit"), reason: z.enum(["sale", "redemption", "maturity"]), ...charges,
    lots: z.array(z.object({ lotId: uuid, quantity: decimal, grossMinor: nonnegative }).strict()).min(1).max(100),
  }).strict(),
]);
export const lotCommandSchema = z.object({
  accountId: uuid, version: z.number().int().nonnegative(), on: dateSchema, reference: label, action: lotActionSchema,
}).strict();
export type LotCommand = z.infer<typeof lotCommandSchema>;
export const lotEffectSchema = z.object({
  cashMinor: minorAmountSchema, contributionMinor: nonnegative, releasedMinor: derivedMinorAmountSchema,
  grossResultMinor: derivedMinorAmountSchema, realizedMinor: derivedMinorAmountSchema,
  allocations: z.array(z.object({ lotId: uuid, costMinor: nonnegative, netMinor: derivedMinorAmountSchema })),
});
export type LotEffect = z.infer<typeof lotEffectSchema>;
export const lotEventSchema = lotCommandSchema.extend({
  id: uuid, source: z.enum(["manual", "hermes"]), recordedAt: z.iso.datetime(),
  transactionId: uuid.nullable(), transferId: uuid.nullable(), effect: lotEffectSchema,
});
export type LotEvent = z.infer<typeof lotEventSchema>;
const quote = z.object({ on: dateSchema, valueMinor: derivedMinorAmountSchema, reference: label, rate: rate.optional(),
  unitPrice: decimal.optional(), net: z.boolean(), executable: z.boolean() });
export const lotSchema = z.object({
  id: uuid, assetId: uuid, purpose, contractedOn: dateSchema, quantity: z.string(), principalMinor: nonnegative, costMinor: nonnegative,
  valueMinor: derivedMinorAmountSchema, valueOn: dateSchema, liquidity: label, immediate: z.boolean(), terms: termsSchema.optional(),
  market: quote.optional(), curve: quote.optional(), realizedMinor: derivedMinorAmountSchema,
  unrealizedMinor: derivedMinorAmountSchema, interestMinor: derivedMinorAmountSchema,
});
export type InvestmentLot = z.infer<typeof lotSchema>;
export const lotBookSchema = z.object({
  version: z.number().int().nonnegative(), lots: z.array(lotSchema), history: z.array(lotEventSchema),
  basePositionId: uuid.optional(), reconciliation: z.object({ on: dateSchema, debitMinor: derivedMinorAmountSchema }).optional(),
  undisclosed: z.array(z.object({ category: investmentCategorySchema, purpose, amountMinor: nonnegative })),
  cashMinor: derivedMinorAmountSchema, immediateMinor: derivedMinorAmountSchema,
  transfers: z.array(z.object({ id: uuid, on: dateSchema, availableMinor: nonnegative })),
});
export type LotBook = z.infer<typeof lotBookSchema>;
