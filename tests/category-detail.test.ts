import { describe, expect, it } from "vitest";
import { mainChanges } from "@/lib/finance/category-detail";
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
  merchant: string,
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t_${++n}`,
  date,
  amount,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant,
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
    tx("2026-11-03", 100, "Grab"),
    tx("2026-11-04", 80, "Cafe"),
    tx("2026-11-20", 900, "Grab"), // after the same point last month
    tx("2026-12-02", 700, "Grab", { subcategory: "Delivery" }),
    tx("2026-12-03", 300, "GRAB 2", { subcategory: "Delivery" }),
    tx("2026-12-04", 50, "", { note: "ข้าว" }),
    tx("2026-12-05", 200, "Grab", { type: "income" }), // refund
    tx("2026-12-06", 5000, "Grab", { status: "void" }),
    tx("2026-12-07", 1000, "KBank", { category: "Transfer" }),
    tx("2026-12-08", 9000, "Job", { type: "income", category: "Salary" }),
  ],
  ...over,
});
const food = (d: ReturnType<typeof buildDashboard>) =>
  d.details!.find((x) => x.category === "Food")!;

describe("what is behind a category", () => {
  it("adds up to the amount on the dashboard, refunds taken off, voided and transfers left out", () => {
    const d = buildDashboard(data(), TODAY);
    const f = food(d);
    expect(f.amount).toBe(850);
    expect(f.amount).toBe(d.categories.lines[0].amount);
    expect(f.entries.map((e) => [e.label, e.amount])).toEqual([
      ["Grab", -200],
      ["ข้าว", 50],
      ["GRAB 2", 300],
      ["Grab", 700],
    ]);
    expect(d.details!.map((x) => x.category)).toEqual(["Food"]);
  });

  it("this month is compared with the same days of last month", () => {
    const f = food(buildDashboard(data(), TODAY));
    expect(f.before).toEqual({ amount: 180, count: 2 });
    // The same shop despite case and branch number; one only in last month stays, with 0.
    expect(f.shops).toEqual([
      { name: "Grab", amount: 800, count: 3, before: 100 },
      { name: "ข้าว", amount: 50, count: 1, before: 0 },
      { name: "Cafe", amount: 0, count: 0, before: 80 },
    ]);
    expect(f.kinds.map((k) => [k.name, k.amount])).toEqual([
      ["Delivery", 1000],
      ["", -150],
    ]);
    expect(mainChanges(f)).toEqual([
      { name: "Grab", diff: 700 },
      { name: "ข้าว", diff: 50 },
    ]);
  });

  it("an earlier month is compared with the whole month before it", () => {
    const f = food(buildDashboard(data(), TODAY, "2026-11"));
    expect(f).toMatchObject({ amount: 1080, count: 3, kinds: [] });
    expect(f.before).toEqual({ amount: 0, count: 0 });
    expect(f.months.map((m) => [m.month, m.amount]).slice(-2)).toEqual([
      ["2026-11", 1080],
      ["2026-12", 850],
    ]);
  });

  it("a month older than the chart moves the chart's end", () => {
    const old = [...data().transactions, tx("2026-03-02", 40, "Cafe")];
    const f = food(
      buildDashboard(data({ transactions: old }), TODAY, "2026-03"),
    );
    expect(f.months.at(-1)).toMatchObject({ month: "2026-03", amount: 40 });
  });

  it("follows the month start day, and has budgets with nothing spent", () => {
    const d = buildDashboard(
      data({
        memory: [{ key: "month_start_day", value: "25", updatedAt: "" }],
        budgets: [{ category: "Transport", amount: 500, note: "" }],
      }),
      TODAY,
    );
    expect(food(d).months.at(-1)).toMatchObject({
      from: "2026-11-25",
      to: "2026-12-24",
      amount: 850,
    });
    expect(d.details!.find((x) => x.category === "Transport")).toMatchObject({
      amount: 0,
      entries: [],
    });
  });
});
