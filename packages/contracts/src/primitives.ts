import { z } from "zod";

export const currencySchema = z.literal("BRL");
const MAX_BIGINT = 9223372036854775807n;
const MIN_BIGINT = -9223372036854775808n;
const minorAmountPattern = /^-?\d+$/;
const positiveMinorAmountPattern = /^[1-9]\d*$/;
export const minorAmountSchema = z.string().regex(minorAmountPattern, "Dinheiro deve ser inteiro em unidades mínimas").refine(value => !minorAmountPattern.test(value) || (BigInt(value) >= MIN_BIGINT && BigInt(value) <= MAX_BIGINT), "Valor excede o intervalo BIGINT do PostgreSQL");
export const derivedMinorAmountSchema = z.string().regex(/^-?\d+$/, "Dinheiro derivado deve ser inteiro em unidades mínimas");
export const positiveMinorAmountSchema = z.string().regex(positiveMinorAmountPattern).refine(value => !positiveMinorAmountPattern.test(value) || BigInt(value) <= MAX_BIGINT, "Valor excede o intervalo BIGINT do PostgreSQL");
export const dateSchema = z.iso.date();
export const idSchema = z.uuid();
export const openingDebtAmountSchema = z.string().regex(positiveMinorAmountPattern).refine(value => !positiveMinorAmountPattern.test(value) || BigInt(value) <= -MIN_BIGINT, "Valor excede o máximo da dívida de abertura");
