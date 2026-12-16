import { investmentCategorySchema, minorAmountSchema, type InvestmentAsset, type InvestmentLot, type LotBook,
  type LotCommand, type LotEffect, type LotEvent, type Portfolio } from "@finance/contracts";
import { DomainError } from "./domain-error.ts";

const invalid = (message: string): never => { throw new DomainError("VALIDATION_ERROR", message); };
const scale = 100000000n;
function units(value: string) {
  const [integer, fraction = ""] = value.split(".");
  return BigInt(integer + fraction.padEnd(8, "0"));
}
function decimal(value: bigint) {
  return (value / scale).toString() + ("." + (value % scale).toString().padStart(8, "0")).replace(/\.?0+$/, "");
}
function priced(quantity: bigint, price: string) {
  return (quantity * units(price) * 100n + scale * scale / 2n) / (scale * scale);
}
const proportion = (amount: string, part: bigint, total: bigint) => BigInt(amount) * part / total;

export function initialBook(portfolio: Portfolio, cashMinor: string): LotBook {
  const book: LotBook = { lots: [], history: [], version: 0, undisclosed: [], transfers: [], cashMinor, immediateMinor: "0" };
  for (const purpose of ["strategic", "reserve"] as const) {
    for (const category of investmentCategorySchema.options) {
      const amountMinor = portfolio[purpose].byCategory[category];
      if (amountMinor) book.undisclosed.push({ category, purpose, amountMinor });
    }
  }
  return book;
}

function findLot(book: LotBook, id: string) {
  return book.lots.find(row => row.id === id && row.quantity !== "0") ?? invalid("Lote encerrado ou inexistente nesta conta.");
}

function resize(lot: InvestmentLot, quantity: bigint, cost: bigint, value: bigint, principal: bigint, split = false) {
  const total = units(lot.quantity);
  if (lot.terms && quantity < total) {
    // Keep rounding residues on the original lot and preserve the acquisition event.
    const remaining = (amount: string) => (split ? proportion(amount, quantity, total) : BigInt(amount) - proportion(amount, total - quantity, total)).toString();
    const { fixedReturnMinor, projection } = lot.terms;
    lot.terms = { ...lot.terms,
      ...(fixedReturnMinor !== undefined && { fixedReturnMinor: remaining(fixedReturnMinor) }),
      ...(projection && { projection: { ...projection, amountMinor: remaining(projection.amountMinor) } }),
    };
  }
  lot.principalMinor = principal.toString();
  lot.quantity = decimal(quantity);
  lot.costMinor = cost.toString();
  lot.valueMinor = value.toString();
  for (const basis of ["curve", "market"] as const) {
    const quote = lot[basis];
    if (quote?.unitPrice && quantity) lot[basis] = { ...quote, valueMinor: priced(quantity, quote.unitPrice).toString() };
    else delete lot[basis];
  }
}

function take(lot: InvestmentLot, quantity: string) {
  const total = units(lot.quantity), part = units(quantity);
  if (!part || part > total) invalid("Quantidade maior que o saldo do lote.");
  const cost = proportion(lot.costMinor, part, total), value = proportion(lot.valueMinor, part, total);
  const principal = proportion(lot.principalMinor, part, total);
  resize(lot, total - part, BigInt(lot.costMinor) - cost, BigInt(lot.valueMinor) - value, BigInt(lot.principalMinor) - principal);
  return { cost, value, principal };
}

// Apply only to a fresh projection. Preview and commit use the same validation and cent allocation.
export function applyLot(book: LotBook, assets: InvestmentAsset[], command: LotCommand, id: string, replay = false): LotEffect {
  const { action: a, on, reference } = command;
  if (book.version !== command.version || (book.history.at(-1)?.on ?? "") > on)
    throw new DomainError("CONFLICT", "Atualize os lotes e use uma data igual ou posterior à última operação.");
  let cash = 0n, contribution = 0n, released = 0n, result = 0n, grossResult = 0n;
  const allocations: LotEffect["allocations"] = [];
  if ((a.kind === "buy" || a.kind === "opening" || a.kind === "terms") && a.terms) {
    const terms = a.terms;
    const contracted = a.kind === "terms" ? findLot(book, a.lotId).contractedOn : a.contractedOn;
    if (terms.maturityOn < contracted || (a.kind !== "terms" && terms.maturityOn < on) || terms.startsOn > terms.maturityOn ||
      (terms.lockUntil && terms.lockUntil > terms.maturityOn) || (terms.projection && terms.projection.on > on))
      invalid("Confira contratação, início, carência, projeção e vencimento.");
    if (terms.mode === "cdi_percent" && (terms.rate.startsWith("-") || !/[1-9]/.test(terms.rate))) invalid("Percentual do CDI deve ser positivo.");
  }
  if (a.kind === "buy" || a.kind === "opening") {
    const asset = assets.find(row => row.id === a.assetId) ?? invalid("Ativo não encontrado.");
    const terms = a.terms;
    if ((asset.category === "fixed_income") !== !!terms) invalid("Informe condições contratuais apenas para renda fixa.");
    if (a.contractedOn > on) invalid("A contratação deve preceder ou coincidir com a liquidação.");
    if (a.unitPrice && priced(units(a.quantity), a.unitPrice) !== BigInt(a.amountMinor)) invalid("Quantidade × preço não confere com o total bruto.");
    const cost = BigInt(a.amountMinor) + BigInt(a.feeMinor);
    if (!minorAmountSchema.safeParse(cost.toString()).success) invalid("Custo fora do intervalo permitido.");
    const value = a.valueMinor ?? a.amountMinor;
    if (a.kind === "opening") {
      cash = -BigInt(a.reconcileDebitMinor ?? 0);
      const rest = book.undisclosed.find(row => row.purpose === a.purpose && row.category === asset.category);
      if (!rest || BigInt(rest.amountMinor) < BigInt(value)) return invalid("Valor superior ao saldo sem detalhamento nesta classe e finalidade.");
      rest.amountMinor = (BigInt(rest.amountMinor) - BigInt(value)).toString();
    } else {
      if (a.bankId && a.transferId) invalid("Escolha uma única origem de recursos.");
      cash = -cost;
      if (a.bankId) contribution = cost;
      if (!replay && BigInt(book.cashMinor) + contribution < cost) invalid("Caixa insuficiente para a compra e seus custos.");
    }
    book.lots.push({ id, assetId: a.assetId, purpose: a.purpose, contractedOn: a.contractedOn,
      quantity: decimal(units(a.quantity)), principalMinor: a.amountMinor, costMinor: cost.toString(), valueMinor: value, valueOn: on,
      liquidity: a.liquidity, immediate: a.immediate, terms, realizedMinor: "0", unrealizedMinor: "0", interestMinor: "0" });
  } else if (a.kind === "terms") {
    const lot = findLot(book, a.lotId);
    if (!lot.terms) invalid("Correção contratual exige um lote de renda fixa.");
    lot.terms = a.terms;
    lot.liquidity = a.liquidity;
    lot.immediate = a.immediate;
  } else if (a.kind === "valuation") {
    const lot = findLot(book, a.lotId);
    if ((a.valueMinor === undefined) === (a.unitPrice === undefined)) invalid("Informe o valor total ou o preço unitário.");
    const valueMinor = a.unitPrice ? priced(units(lot.quantity), a.unitPrice).toString() : a.valueMinor!;
    if (!minorAmountSchema.safeParse(valueMinor).success) invalid("Avaliação fora do intervalo permitido.");
    if (a.basis === "manual" && !a.useForWealth) invalid("Um reajuste manual deve atualizar o patrimônio.");
    if (a.basis !== "manual") lot[a.basis] = { on, valueMinor, reference, rate: a.rate, unitPrice: a.unitPrice, net: a.net, executable: a.executable };
    if (a.useForWealth) { lot.valueMinor = valueMinor; lot.valueOn = on; }
  } else if (a.kind === "reclassify") {
    const lot = findLot(book, a.lotId);
    if (lot.purpose === a.purpose) invalid("Escolha outra finalidade.");
    if (units(a.quantity) === units(lot.quantity)) lot.purpose = a.purpose;
    else {
      const split = { ...lot, id, purpose: a.purpose, realizedMinor: "0", interestMinor: "0" };
      const { cost, value, principal } = take(lot, a.quantity);
      resize(split, units(a.quantity), cost, value, principal, true);
      book.lots.push(split);
    }
  } else {
    const gross = BigInt(a.grossMinor), charges = BigInt(a.feeMinor) + BigInt(a.taxMinor);
    cash = gross - charges;
    if (a.tradedOn > on || cash < 0n) invalid("Confira a data da operação, taxas e impostos.");
    if (a.kind === "payment") {
      const lot = findLot(book, a.lotId);
      released = BigInt(a.principalMinor);
      if (!gross || a.tradedOn < lot.contractedOn || released > gross || released > BigInt(lot.costMinor)
        || released > BigInt(lot.principalMinor)) invalid("Confira a amortização, o valor recebido e o saldo do lote.");
      if (!replay && released > 0n && released === BigInt(lot.principalMinor))
        invalid("Para amortizar todo o principal, use Vender ou resgatar com a quantidade restante.");
      lot.costMinor = (BigInt(lot.costMinor) - released).toString();
      lot.principalMinor = (BigInt(lot.principalMinor) - released).toString();
      lot.valueMinor = a.balanceAfterMinor;
      lot.valueOn = on;
      lot.interestMinor = (BigInt(lot.interestMinor) + gross - released).toString();
      lot.realizedMinor = (BigInt(lot.realizedMinor) + cash - released).toString();
      delete lot.market;
      delete lot.curve;
      allocations.push({ lotId: lot.id, costMinor: released.toString(), netMinor: cash.toString() });
    } else {
      if (new Set(a.lots.map(row => row.lotId)).size !== a.lots.length ||
        a.lots.reduce((sum, row) => sum + BigInt(row.grossMinor), 0n) !== gross)
        invalid("Use cada lote uma vez e confira a soma dos valores brutos.");
      let allocated = 0n, cumulative = 0n;
      const assetId = findLot(book, a.lots[0].lotId).assetId;
      for (const row of a.lots) {
        const lot = findLot(book, row.lotId);
        if (lot.assetId !== assetId || a.tradedOn < lot.contractedOn) invalid("Escolha lotes do mesmo ativo adquiridos até a data de negociação.");
        if (a.reason === "maturity" && (!lot.terms || a.tradedOn < lot.terms.maturityOn || units(lot.quantity) !== units(row.quantity)))
          invalid("O vencimento exige a data contratada atingida e a quantidade integral restante.");
        if (a.reason === "redemption" && lot.terms?.lockUntil && a.tradedOn < lot.terms.lockUntil) invalid("Resgate durante a carência.");
        const { cost } = take(lot, row.quantity);
        cumulative += BigInt(row.grossMinor);
        const net = gross ? cash * cumulative / gross - allocated : 0n;
        allocated += net;
        released += cost;
        lot.realizedMinor = (BigInt(lot.realizedMinor) + net - cost).toString();
        allocations.push({ lotId: lot.id, costMinor: cost.toString(), netMinor: net.toString() });
      }
    }
    grossResult = gross - released;
    result = cash - released;
  }
  book.version++;
  if (!replay) book.cashMinor = (BigInt(book.cashMinor) + cash + contribution).toString();
  for (const lot of book.lots) lot.unrealizedMinor = (BigInt(lot.valueMinor) - BigInt(lot.costMinor)).toString();
  return { cashMinor: cash.toString(), contributionMinor: contribution.toString(), releasedMinor: released.toString(),
    realizedMinor: result.toString(), grossResultMinor: grossResult.toString(), allocations };
}

export function projectLots(book: LotBook, assets: InvestmentAsset[], events: LotEvent[], on: string, portfolio: Portfolio) {
  const realized = new Map<InvestmentLot["purpose"], bigint>();
  for (const event of events) {
    const effect = applyLot(book, assets, event, event.id, true);
    if (event.action.kind === "opening" && !realized.has(event.action.purpose)) realized.set(event.action.purpose, 0n);
    for (const row of effect.allocations) {
      const lot = book.lots.find(item => item.id === row.lotId)!;
      realized.set(lot.purpose, (realized.get(lot.purpose) ?? 0n) + BigInt(row.netMinor) - BigInt(row.costMinor));
    }
    book.history.push(event);
  }
  let immediate = 0n;
  for (const key of ["strategic", "reserve"] as const) {
    const scope = portfolio[key];
    const rest = book.undisclosed.filter(row => row.purpose === key && row.amountMinor !== "0");
    scope.byCategory = Object.fromEntries(rest.map(row => [row.category, row.amountMinor]));
    if (key === "reserve") portfolio.liquidity = portfolio.liquidity.flatMap(item => {
      const balance = rest.find(row => row.category === item.category);
      return balance ? [{ ...item, amountMinor: balance.amountMinor }] : [];
    });
    let gain = realized.get(key) ?? 0n;
    for (const lot of book.lots.filter(row => row.purpose === key)) {
      gain += BigInt(lot.unrealizedMinor);
      if (lot.quantity === "0") continue;
      const asset = assets.find(row => row.id === lot.assetId)!;
      scope.byCategory[asset.category] = (BigInt(scope.byCategory[asset.category] ?? 0) + BigInt(lot.valueMinor)).toString();
      if (key === "reserve") {
        const available = lot.immediate && (!lot.terms?.lockUntil || lot.terms.lockUntil <= on);
        if (available) immediate += BigInt(lot.valueMinor);
        portfolio.liquidity.push({ accountId: events[0].accountId, category: asset.category, lotId: lot.id,
          assetName: asset.name, valueOn: lot.valueOn, amountMinor: lot.valueMinor, terms: lot.liquidity, immediate: available });
      }
    }
    scope.amountMinor = Object.values(scope.byCategory).reduce((sum, amount) => sum + BigInt(amount), 0n).toString();
    if (realized.has(key) || book.lots.some(lot => lot.purpose === key)) scope.gainMinor = rest.length ? null : gain.toString();
  }
  portfolio.immediateMinor = book.immediateMinor = immediate.toString();
}
