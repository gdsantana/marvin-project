import type { investmentCategorySchema } from "@finance/contracts";

export const investmentCategoryLabels: Record<(typeof investmentCategorySchema.options)[number], string> = {
  fixed_income: "Renda fixa",
  stocks: "Ações",
  real_estate_funds: "Fundos imobiliários",
  crypto: "Cripto",
};
