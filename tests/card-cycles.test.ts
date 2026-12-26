import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/lib/finance/accounts";
import { cardCycles, cycleContaining } from "@/lib/finance/card-cycles";
import { buildDashboard } from "@/lib/finance/dashboard";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { buildContext } from "@/lib/finance/prompt";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";
import { daySettingsChange } from "@/lib/settings-protocol";

const TODAY = "2026-12-26";
const KTC: AccountRow = {
  name: "KTC · Card · 2222",
  type: "card",
  last4: "2222",
  statementDay: 21,
  dueDay: 5,
  note: "main card",
  row: 3,
};
const SCB: AccountRow = {
  name: "SCB · Savings · 1111",
  type: "bank",
  last4: "1111",
  statementDay: 0,
  note: "",
  row: 2,
};
let n = 0;
const tx = (
  date: string,
  amount: number,
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t_${++n}`,
  date,
  amount,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "",
  account: KTC.name,
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  description: "",
  ...over,
});
const data = (
  transactions: Transaction[] = [],
  accounts: AccountRow[] = [{ ...SCB }, { ...KTC }],
): Snapshot => ({
  ...emptySnapshot(),
  transactions,
  accounts,
  categories: [
    { category: "Food", subcategory: "", kind: "expense", note: "" },
    { category: "Transfer", subcategory: "", kind: "transfer", note: "" },
  ],
});
const sent = (date: string, amount: number, merchant = KTC.name) =>
  tx(date, amount, { category: "Transfer", account: SCB.name, merchant });
const received = (date: string, amount: number) =>
  tx(date, amount, { category: "Transfer", type: "income" });

describe("cycle dates", () => {
  it("runs from the day after one closing day to the next", () => {
    expect(cycleContaining("2026-12-21", 21, 5)).toEqual({
      from: "2026-11-22",
      to: "2026-12-21",
      due: "2027-01-05",
    });
    expect(cycleContaining("2026-12-22", 21, 5)).toEqual({
      from: "2026-12-22",
      to: "2027-01-21",
      due: "2027-02-05",
    });
  });

  it("a due day after the closing day is in the same month; no due day is ''", () => {
    expect(cycleContaining("2026-12-03", 5, 25).due).toBe("2026-12-25");
    expect(cycleContaining("2026-12-03", 5, 0).due).toBe("");
  });

  it("day 31 is the last day of short months, with no gap or overlap", () => {
    expect(cycleContaining("2027-02-10", 31, 15)).toEqual({
      from: "2027-02-01",
      to: "2027-02-28",
      due: "2027-03-15",
    });
    expect(cycleContaining("2027-03-01", 31, 15).from).toBe("2027-03-01");
    expect(cycleContaining("2027-02-28", 30, 0).to).toBe("2027-02-28");
    expect(cycleContaining("2027-03-01", 30, 0)).toMatchObject({
      from: "2027-03-01",
      to: "2027-03-30",
    });
  });
});

describe("card cycles", () => {
  const purchases = [
    tx("2026-11-21", 999), // the cycle before the last
    tx("2026-11-22", 1000),
    tx("2026-12-21", 500),
    tx("2026-12-22", 300),
    tx("2026-12-23", 50, { type: "income" }), // refund
    tx("2026-12-24", 70, { status: "void" }),
    tx("2026-12-24", 80, { account: SCB.name }),
  ];
  const ktc = (extra: Transaction[] = []) =>
    cardCycles(data([...purchases, ...extra]), TODAY)[0];

  it("adds up this cycle and the last bill", () => {
    expect(ktc()).toMatchObject({
      now: { from: "2026-12-22", charged: 250, due: "2027-02-05", daysLeft: 27 },
      last: { charged: 1500, paid: 0, left: 1500, due: "2027-01-05" },
    });
  });

  it("a payment counts from either side, and once when it is on both", () => {
    expect(ktc([sent("2026-12-24", 1500)]).last?.left).toBe(0);
    expect(ktc([sent("2026-12-24", 1500, "จ่ายบัตร KTC")]).last?.left).toBe(0);
    expect(ktc([received("2026-12-25", 600)]).last?.left).toBe(900);
    expect(
      ktc([sent("2026-12-24", 600), received("2026-12-25", 600)]).last,
    ).toMatchObject({ paid: 600, left: 900 });
    expect(ktc([received("2026-12-25", 600)]).now?.charged).toBe(250);
  });

  it("other transfers and payments before the closing day don't pay it", () => {
    expect(
      ktc([sent("2026-12-24", 1500, "Mum"), sent("2026-12-05", 1500)]).last
        ?.left,
    ).toBe(1500);
  });

  it("no closing day: no cycle; closed cards and banks aren't listed", () => {
    expect(
      cardCycles(data([], [SCB, { ...KTC, statementDay: 0 }]), TODAY),
    ).toMatchObject([{ now: null, last: null }]);
    expect(cardCycles(data([], [SCB, { ...KTC, closed: true }]), TODAY)).toEqual(
      [],
    );
  });

  it("the dashboard has them for this month only, and the AI gets the numbers", () => {
    const d = data(purchases);
    expect(buildDashboard(d, TODAY).cards).toHaveLength(1);
    expect(buildDashboard(d, TODAY, "2026-11").cards).toEqual([]);
    expect(buildContext(d, TODAY)).toContain(
      "- KTC · Card · 2222: this cycle 2026-12-22 to 2027-01-21: ฿250 so far, due 2027-02-05; last bill 2026-11-22 to 2026-12-21: ฿1,500, ฿1,500 with no payment in the sheet, due 2027-01-05.",
    );
  });
});

describe("setting the days", () => {
  it("by chat: an empty field keeps what is saved", () => {
    const s = new Session(data());
    const r = runTool(
      s,
      "save_account",
      {
        name: KTC.name,
        type: "card",
        last4: "",
        statement_day: 0,
        due_day: 10,
        note: "",
      },
      TODAY,
    );
    expect(r.isError).toBe(false);
    expect(s.data.accounts[1]).toMatchObject({
      last4: "2222",
      statementDay: 21,
      dueDay: 10,
      note: "main card",
    });
  });

  it("the page accepts only real days", () => {
    const ok = (x: unknown) => daySettingsChange.safeParse(x).success;
    expect(ok({ startDay: "last" })).toBe(true);
    expect(ok({ startDay: 25 })).toBe(true);
    expect(ok({ startDay: 0 })).toBe(false);
    expect(ok({ card: "KTC", statementDay: 0, dueDay: 31 })).toBe(true);
    expect(ok({ card: "KTC", statementDay: 32, dueDay: 5 })).toBe(false);
    expect(ok({ startDay: 25, card: "KTC" })).toBe(false);
  });
});
