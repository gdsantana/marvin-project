export const investmentFixture = {
  currency: "BRL",
  openingHoldings: [
    { name: "Banco do Brasil", symbol: "BBAS3", assetType: "stock", amountMinor: "125000" },
    { name: "Itaú Unibanco", symbol: "ITUB4", assetType: "stock", amountMinor: "190000" },
    { name: "Vale", symbol: "VALE3", assetType: "stock", amountMinor: "160000" },
    { name: "Fundo imobiliário TRFX11", symbol: "TRFX11", assetType: "fii", amountMinor: "120000" },
    { name: "Fundo imobiliário MRFX11", symbol: "MRFX11", assetType: "fii", amountMinor: "90000" },
    { name: "Tesouro Selic", assetType: "government_bond", amountMinor: "350000" },
    { name: "Tesouro IPCA+", assetType: "government_bond", amountMinor: "240000" },
    { name: "CDB pós-fixado fictício", assetType: "cdb", amountMinor: "300000" },
    { name: "CDB prefixado fictício", assetType: "cdb", amountMinor: "200000" },
    { name: "Bitcoin", symbol: "BTC", assetType: "cryptocurrency", amountMinor: "85000" },
  ],
} as const;
