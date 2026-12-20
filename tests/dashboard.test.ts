import { describe, expect, it } from "vitest";
import { buildDashboard } from "@/lib/finance/dashboard";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";

const TODAY = "2026-12-10";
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
  account: "Cash",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  description: "",
  ...over,
});
const data = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  transactions: [
    tx("2026-11-03", 100),
    tx("2026-11-20", 900), // after the same point last month: not in the comparison
    tx("2026-12-02", 300),
    tx("2026-12-05", 50000, { type: "income", category: "Salary" }),
    tx("2026-12-06", 1000, { category: "Transfer" }), // neither spending nor income
    tx("2026-12-08", 200, { status: "void" }),
  ],
  ...over,
});

describe("dashboard", () => {
  it("this month: spent, income, days left, and last month at the same point", () => {
    const d = buildDashboard(data(), TODAY);
    expect(d).toMatchObject({
      month: "2026-12",
      current: true,
      spent: 300,
      income: 50000,
      daysLeft: 22,
      days: 31,
      sameTimeLastMonth: 100,
    });
    expect(d.months.map((m) => [m.month, m.spent])).toEqual([
      ["2026-07", 0],
      ["2026-08", 0],
      ["2026-09", 0],
      ["2026-10", 0],
      ["2026-11", 1000],
      ["2026-12", 300],
    ]);
    expect(d.budget).toBeNull(); // no budgets set
  });

  it("an earlier month has no 'same point' and no days left", () => {
    const d = buildDashboard(data(), TODAY, "2026-11");
    expect(d).toMatchObject({
      month: "2026-11",
      current: false,
      spent: 1000,
      daysLeft: 0,
      sameTimeLastMonth: null,
      commitments: null,
    });
    expect(d.months.at(-1)?.month).toBe("2026-12"); // the trend still ends at this month
  });

  it("follows the month start day", () => {
    const d = buildDashboard(
      data({
        memory: [{ key: "month_start_day", value: "25", updatedAt: "" }],
      }),
      TODAY,
    );
    expect(d).toMatchObject({
      from: "2026-11-25",
      to: "2026-12-24",
      spent: 300,
    });
  });

  it("what is waiting: review items, money owed each way, budgets", () => {
    const shared = (
      person: string,
      amount: number,
      direction: "they_owe" | "i_owe",
      status: "open" | "settled" = "open",
    ) => ({
      id: `s_${++n}`,
      date: "2026-12-01",
      person,
      description: "",
      amount,
      direction,
      status,
      settledAt: "",
      transactionId: "",
      createdAt: "",
    });
    const d = buildDashboard(
      data({
        shared: [
          shared("Ize", 100, "they_owe"),
          shared("Ize", 50, "they_owe"),
          shared("Bo", 30, "they_owe", "settled"),
          shared("Mom", 500, "i_owe"),
        ],
        reviews: [
          {
            id: "r_1",
            date: "2026-12-01",
            amount: 5,
            description: "",
            account: "",
            question: "",
            status: "open",
            createdAt: "",
            resolvedAt: "",
            type: "expense",
            ref: "",
            source: "statement",
          },
        ],
        budgets: [{ category: "Food", amount: 3000, note: "" }],
      }),
      TODAY,
    );
    expect(d.waiting).toMatchObject({
      reviews: 1,
      theyOwe: [{ person: "Ize", amount: 150 }],
      iOwe: [{ person: "Mom", amount: 500 }],
      list: null,
    });
    expect(d.budget?.lines).toEqual([
      { category: "Food", budget: 3000, spent: 300 },
    ]);
  });
});
