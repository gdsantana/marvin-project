import assert from "node:assert/strict";
import { test } from "node:test";
import { canPayStatement, dueStatements, openingDebtCards, openingDebtMoveTargets, type AccountOption, type StatementOption } from "../components/workspace-types";

const statement = (id: string, change: Partial<StatementOption> = {}): StatementOption =>
  ({ id, cardAccountId: "a", cardAccountName: "Cartão", currency: "BRL", status: "open", dueOn: "2026-12-28", closingOn: "2026-12-20", paidMinor: "0", ...change });

test("due statements keep closed ones and only the next open one of each card", () => {
  const rows = [
    statement("vencida", { dueOn: "2026-11-05", status: "overdue" }), statement("futura", { dueOn: "2027-01-05" }),
    statement("atual", { dueOn: "2026-12-05" }), statement("outro cartão", { cardAccountId: "b", dueOn: "2027-02-05" }),
  ];
  assert.deepEqual(dueStatements(rows).map(row => row.id), ["vencida", "atual", "outro cartão"]);
});

test("only a closed statement with something left can be paid", () => {
  const payable = (status: StatementOption["status"], remainingMinor?: string) => canPayStatement(statement("fatura", { status, remainingMinor }));
  for (const status of ["closed", "partially_paid", "overdue"] as const) assert.equal(payable(status, "1"), true, status);
  for (const [status, remaining] of [["open", "1"], ["paid", "1"], ["closed", "0"], ["closed", "-1"], ["closed", undefined]] as const) assert.equal(payable(status, remaining), false, `${status} ${remaining}`);
});

test("the opening debt can move only to an earlier unpaid statement of the same card", () => {
  const source = statement("origem", { openingDebtMinor: "80000" });
  const target = statement("novembro", { closingOn: "2026-11-20", status: "closed" });
  const others = [source, statement("paga", { closingOn: "2026-10-20", paidMinor: "1" }), statement("outro cartão", { cardAccountId: "b", closingOn: "2026-11-20" }), statement("posterior", { closingOn: "2027-01-20" })];
  assert.deepEqual(openingDebtMoveTargets([target, ...others], source).map(row => row.id), ["novembro"]);

  const card = (id: string, change: Partial<AccountOption> = {}): AccountOption => ({ id, name: id, type: "credit_card", currency: "BRL", balanceMinor: "-80000", ...change });
  const offered = (accounts: AccountOption[], statements: StatementOption[], openingDebtTargets?: StatementOption[]) =>
    openingDebtCards({ accounts, statements, openingDebtTargets, categories: [], transactions: [], institutions: [] }).map(account => account.id);
  assert.deepEqual(offered([card("sem vínculo", { hasUnallocatedOpeningDebt: true }), card("a"), card("b")], others, [target]), ["sem vínculo", "a"]);
  assert.deepEqual(offered([card("a")], others), [], "sem destino");
  assert.deepEqual(offered([card("a", { isArchived: true })], others, [target]), []);
  assert.deepEqual(offered([card("a")], [{ ...source, paidMinor: "1" }], [target]), [], "a fatura de origem já foi paga");
});
