import { investmentFixture } from "../../../../fixtures/investment-portfolio";

const classes = [
  { label: "Renda fixa", types: ["government_bond", "cdb"], fill: "var(--chart-income)" },
  { label: "Ações", types: ["stock"], fill: "var(--chart-2)" },
  { label: "Fundos imobiliários", types: ["fii"], fill: "var(--chart-3)" },
  { label: "Cripto", types: ["cryptocurrency"], fill: "#b9a5f6" },
];

const total = investmentFixture.openingHoldings.reduce((sum, holding) => sum + BigInt(holding.amountMinor), 0n);
const percentFormat = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

function formatShare(amount: bigint, total: bigint) {
  return percentFormat.format(total > 0n ? Number((amount * 1000n + total / 2n) / total) / 1000 : 0);
}

export const investmentDemo = {
  currency: investmentFixture.currency,
  classes: classes.map(({ label, types, fill }) => {
    const holdings = investmentFixture.openingHoldings.filter(holding => types.includes(holding.assetType));
    const subtotal = holdings.reduce((sum, holding) => sum + BigInt(holding.amountMinor), 0n);
    return {
      label, fill, amountMinor: subtotal.toString(), share: formatShare(subtotal, total),
      holdings: holdings.map((holding, index) => ({
        ...holding,
        label: "symbol" in holding ? holding.symbol : holding.name,
        fill: classes[index % classes.length]!.fill,
        share: formatShare(BigInt(holding.amountMinor), subtotal),
      })),
    };
  }),
};
