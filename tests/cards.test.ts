import { describe, expect, it } from "vitest";
import { CardMaker } from "@/lib/finance/cards";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { buildContext } from "@/lib/finance/prompt";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20";
let n = 0;
const tx = (
  date: string,
  amount: number,
  category: string,
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t_${++n}`,
  date,
  amount,
  type: "expense",
  category,
  subcategory: "",
  merchant: "",
  note: "",
  account: "Cash",
  description: "",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  ...over,
});
const budget = (category: string, amount: number) => ({
  category,
  amount,
  note: "",
});

const data = snap({
  transactions: [
    tx("2026-12-02", 3000, "Food"),
    tx("2026-12-15", 3500, "Food"),
    tx("2026-12-10", 900, "Transport"),
    tx("2026-12-11", 5000, "Transfer"), // not spending
    tx("2026-12-12", 400, "Food", { status: "void" }), // cancelled
    tx("2026-11-05", 2000, "Food"),
    tx("2026-11-06", 1200, "Transport"),
    tx("2026-10-01", 800, "Shopping"),
  ],
  budgets: [
    budget("food", 6000),
    budget("Transport", 2000),
    budget("Total", 20000),
    budget("Shopping", 0),
  ],
});

describe("budget card", () => {
  const card = new CardMaker(data, TODAY).budget("2026-12");

  it("adds up this month against each budget, with days left", () => {
    expect(card).toMatchObject({
      month: "2026-12",
      from: "2026-12-01",
      to: "2026-12-31",
      spent: 7400,
      daysLeft: 12,
    });
    expect(card.lines).toEqual([
      { category: "Food", budget: 6000, spent: 6500 }, // name as in the Categories tab; over budget
      { category: "Transport", budget: 2000, spent: 900 },
    ]);
    expect(card.total).toEqual({
      category: "Total",
      budget: 20000,
      spent: 7400,
    });
  });

  it("works out a per-day amount for the rest of the month", () => {
    expect(
      CardMaker.perDay({ category: "Transport", budget: 2000, spent: 900 }, 12),
    ).toBe(91);
    expect(
      CardMaker.perDay({ category: "Food", budget: 6000, spent: 6500 }, 12),
    ).toBe(0);
  });

  it("follows the user's month start day", () => {
    const payday = snap({
      ...data,
      memory: [{ key: "month_start_day", value: "15", updatedAt: "" }],
    });
    const c = new CardMaker(payday, TODAY).budget("2026-12");
    expect(c).toMatchObject({
      from: "2026-12-15",
      to: "2027-01-14",
      spent: 3500,
      daysLeft: 26,
    });
  });

  it("is summarised for the AI's context", () => {
    expect(new CardMaker(data, TODAY).describeBudgets()).toBe(
      "Budgets this month (12 days left): Total ฿7,400 of ฿20,000; Food ฿6,500 of ฿6,000; Transport ฿900 of ฿2,000.",
    );
    expect(new CardMaker(snap(), TODAY).describeBudgets()).toBe(
      "Budgets: none set.",
    );
  });
});

describe("charts", () => {
  const maker = new CardMaker(data, TODAY);

  it("spending by category, biggest first, folding the tail into one line", () => {
    expect(maker.categories("2026-12").lines).toEqual([
      { category: "Food", amount: 6500 },
      { category: "Transport", amount: 900 },
    ]);
    const many = snap({
      transactions: Array.from({ length: 10 }, (_, i) =>
        tx("2026-12-01", 100 + i, `C${i}`),
      ),
    });
    const lines = new CardMaker(many, TODAY).categories("2026-12").lines;
    expect(lines).toHaveLength(8);
    expect(lines.at(-1)).toEqual({
      category: "Everything else",
      amount: 100 + 101 + 102,
    });
  });

  it("a trend per month, for all spending or one category", () => {
    expect(
      maker.trend("2026-12", 3, "").points.map((p) => [p.month, p.amount]),
    ).toEqual([
      ["2026-10", 800],
      ["2026-11", 3200],
      ["2026-12", 7400],
    ]);
    expect(
      maker.trend("2026-12", 2, "Food").points.map((p) => p.amount),
    ).toEqual([2000, 6500]);
  });

  it("compares a month with the one before, by category", () => {
    expect(maker.compare("2026-12")).toMatchObject({
      a: { month: "2026-12" },
      b: { month: "2026-11" },
      lines: [
        { category: "Food", a: 6500, b: 2000 },
        { category: "Transport", a: 900, b: 1200 },
      ],
    });
  });
});

describe("budget and chart tools", () => {
  it("set_budget saves a monthly budget, updates it, and shows the budget card", () => {
    const s = new Session(
      snap({ budgets: [{ ...budget("Food", 5000), row: 2 }] }),
    );
    expect(
      runTool(s, "set_budget", { category: "food", amount: 6000 }, TODAY)
        .isError,
    ).toBe(false);
    expect(s.ops).toEqual([
      {
        kind: "update-budget",
        budget: { category: "Food", amount: 6000, note: "", row: 2 },
      },
    ]);
    expect(
      runTool(s, "set_budget", { category: "total", amount: 20000 }, TODAY)
        .isError,
    ).toBe(false);
    expect(s.data.budgets.map((b) => [b.category, b.amount])).toEqual([
      ["Food", 6000],
      ["Total", 20000],
    ]);
    expect(s.cards.map((c) => c.kind)).toEqual(["budget", "budget"]);
  });

  it("set_budget only takes spending categories", () => {
    const s = new Session(snap());
    expect(
      runTool(s, "set_budget", { category: "Salary", amount: 1 }, TODAY)
        .isError,
    ).toBe(true);
    expect(
      runTool(s, "set_budget", { category: "Pets", amount: 1 }, TODAY).isError,
    ).toBe(true);
    expect(
      runTool(s, "set_budget", { category: "Food", amount: -5 }, TODAY).isError,
    ).toBe(true);
  });

  it("show_chart adds a card; asks to set budgets first when there are none", () => {
    const s = new Session(structuredClone(data));
    const chart = (kind: string, over = {}) =>
      runTool(
        s,
        "show_chart",
        { kind, month: "", months: 0, category: "", ...over },
        TODAY,
      );
    expect(chart("trend", { category: "Food" }).isError).toBe(false);
    expect(chart("compare").isError).toBe(false);
    expect(s.cards.map((c) => c.kind)).toEqual(["trend", "compare"]);
    expect((s.cards[0] as { points: unknown[] }).points).toHaveLength(6);
    expect(chart("categories", { month: "2027-01" }).isError).toBe(true); // hasn't started
    expect(chart("trend", { category: "Pets" }).isError).toBe(true);
    expect(
      runTool(
        new Session(snap()),
        "show_chart",
        { kind: "budget", month: "", months: 0, category: "" },
        TODAY,
      ).isError,
    ).toBe(true);
  });

  it("budgets are in the AI's context", () => {
    expect(buildContext(data, TODAY)).toContain(
      "Budgets this month (12 days left): Total ฿7,400 of ฿20,000",
    );
  });
});
