import type { LotCommand } from "@finance/contracts";
import { addMonths, type FinanceService } from "@finance/domain";

export async function seed(service: FinanceService, today: string) {
  const bank = await service.createInstitution({ name: "Nubank" }, "bank");
  const broker = await service.createInstitution({ name: "XP" }, "broker");
  const base = { openingDate: addMonths(today, -6, 1), currency: "BRL", institutionId: bank };
  const checking = await service.createAccount({ ...base, id: "00000000-0000-4000-8000-000000000001", name: "Conta Nubank", type: "checking", openingBalanceMinor: 284050n }, "checking");
  const investment = await service.createAccount({
    ...base, id: "00000000-0000-4000-8000-000000000002", name: "Carteira XP", type: "investment", institutionId: broker,
    openingReserveByCategory: { fixed_income: "900000" },
    openingBalanceMinor: 42000n, openingInvestments: { fixed_income: "1450000", stocks: "480000", real_estate_funds: "325000" },
  }, "investment");
  const settings = { closingDay: 21, dueDay: 28, creditLimitMinor: 800000n, billingTimezone: "America/Sao_Paulo", billingMode: "automatic", reportingAccountId: checking } as const;
  const card = await service.createAccount({ ...base, name: "Nubank", type: "credit_card", openingBalanceMinor: 0n, cardSettings: settings }, "card");
  const secondCard = await service.createAccount({ ...base, institutionId: broker, name: "XP Visa", type: "credit_card", openingBalanceMinor: 0n, cardSettings: { ...settings, closingDay: 5, dueDay: 12, creditLimitMinor: 450000n } }, "visa");
  const category = (name: string, type: "income" | "expense" = "expense") => service.createCategory({ name, type, parentId: null }, name);
  const salary = await category("Salário", "income"), food = await category("Alimentação"), home = await category("Moradia");
  const transport = await category("Transporte"), leisure = await category("Lazer"), shopping = await category("Compras");
  const freelance = await category("Freelance", "income");
  await service.configureReserve({ goalMinor: null, goalMonths: 6, version: null, essentialCategoryIds: [home, food, transport] }, "reserve", "manual");
  const pastPurchases = [
    ["Hospedagem", leisure, "98000"], ["Fones de ouvido", shopping, "35990"], ["Revisão do carro", transport, "146000"],
    ["Restaurante", food, "19860"], ["Estante", home, "87500"],
  ] as const;
  const metadata = { source: "manual", reviewStatus: "confirmed" } as const;
  const day = Number(today.slice(-2));
  for (let month = -5; month <= 0; month++) {
    const date = (d: number) => addMonths(today, month, month ? d : Math.min(d, day));
    await service.createIncome({ ...metadata, occurredOn: date(1), accountId: checking, categoryId: salary, description: "Salário", amountMinor: month < -2 ? "680000" : "720000" }, "salary" + month);
    if (month === -4 || month === -1) {
      await service.createIncome({ ...metadata, occurredOn: date(16), accountId: checking, categoryId: freelance, description: "Projeto freelancer", amountMinor: month === -4 ? "125000" : "84000" }, "freelance" + month);
    }
    const previous = pastPurchases[month + 5];
    if (previous) {
      const [description, categoryId, totalAmountMinor] = previous;
      await service.createCreditPurchase({ ...metadata, occurredOn: date(12), description, cardAccountId: card, totalAmountMinor, installmentCount: 1,
        allocations: [{ categoryId, amountMinor: totalAmountMinor }] }, "credit" + month);
    }
    const expenses = [
      [3, "Aluguel", home, "225000"], [5, "Mercado do bairro", food, String(80660 + month * 3715)],
      [8, "Combustível", transport, String(26430 - month * 953)], [12, "Cinema", leisure, "7800"],
    ] as const;
    for (const [d, description, categoryId, amountMinor] of expenses) {
      await service.createExpense({ ...metadata, occurredOn: date(d), accountId: checking, description, amountMinor,
        paymentMethod: categoryId === home ? "pix" : "debit", allocations: [{ categoryId, amountMinor }] }, description + month);
    }
    await service.createTransfer({ ...metadata, occurredOn: date(10), description: "Aporte mensal", fromAccountId: checking, toAccountId: investment, amountMinor: "150000" }, "investment" + month);
  }
  // Recorded lots lock the aggregate position, so the income example has its own account.
  const fundAccount = await service.createAccount({ ...base, name: "Fundos XP", type: "investment", institutionId: broker, openingBalanceMinor: 155000n }, "funds");
  const asset = await service.createInvestmentAsset({ name: "Fundo imobiliário fictício", category: "real_estate_funds", type: "FII", code: "DEMO11" }, "fund", "manual");
  const operation = (version: number, on: string, reference: string, action: LotCommand["action"]) =>
    service.recordLot({ accountId: fundAccount, version, on, reference, action }, reference, "manual");
  const bought = addMonths(today, -4, 11);
  const lotId = await operation(0, bought, "Compra de cotas", { kind: "buy", assetId: asset, purpose: "strategic", contractedOn: bought,
    quantity: "150", amountMinor: "150000", feeMinor: "0", liquidity: "Negociação em bolsa", immediate: false });
  let version = 1;
  for (const [index, amount] of ["1240", "1310", "1285", "1360"].entries()) {
    const month = index - 3, on = addMonths(today, month, month ? 14 : Math.min(14, day));
    await operation(version++, on, `Rendimento ${index + 1}`, { kind: "payment", lotId, tradedOn: on, grossMinor: amount, feeMinor: "0", taxMinor: "0", principalMinor: "0", balanceAfterMinor: "150000" });
  }
  const purchase = (cardAccountId: string, description: string, categoryId: string, totalAmountMinor: string, installmentCount: number) =>
    service.createCreditPurchase({ ...metadata, occurredOn: today, cardAccountId, description, totalAmountMinor, installmentCount,
      allocations: [{ categoryId, amountMinor: totalAmountMinor }] }, description);
  await purchase(secondCard, "Ingressos de show", leisure, "36000", 3);
  await purchase(card, "Cadeira de escritório", shopping, "96000", 4);
  await purchase(card, "Padaria", food, "3590", 1);
  for (const statement of await service.closeAutomaticStatements(today)) {
    if (statement.dueOn > today) continue;
    const { remainingMinor } = await service.statementDetail(statement.id);
    await service.payStatement({ ...metadata, occurredOn: statement.dueOn, statementId: statement.id, fromAccountId: checking,
      description: "Pagamento de fatura Nubank", amountMinor: remainingMinor.toString() }, "payment" + statement.id);
  }
  await service.createExpenseForecast({ accountId: checking, categoryId: home, expectedOn: addMonths(today, day < 25 ? 0 : 1, 25), amountMinor: "11990", description: "Internet" }, "internet");
  return { checking, card, food, shopping };
}
