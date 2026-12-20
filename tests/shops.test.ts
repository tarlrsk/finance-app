import { describe, expect, it } from "vitest";
import { Categories } from "@/lib/finance/categories";
import {
  emptySnapshot,
  type Rule,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { categorize, type StatementLine } from "@/lib/finance/statements";
import { describeMixedShops, shopHistory } from "@/lib/finance/shops";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20";
let n = 0;
const tx = (
  merchant: string,
  category: string,
  subcategory = "",
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t_${++n}`,
  date: "2026-11-03",
  amount: 60,
  type: "expense",
  category,
  merchant,
  note: "",
  account: "KBank",
  source: "statement",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  subcategory,
  description: `PAY ${merchant.toUpperCase()}`,
  ...over,
});
const line = (
  merchant: string,
  category: string | null = null,
  subcategory = "",
): StatementLine => ({
  date: "2026-12-03",
  amount: 60,
  type: "expense",
  description: `PAY ${merchant.toUpperCase()}`,
  ref: "",
  category,
  subcategory,
  merchant,
  question: "What was this?",
});
const CATS = new Categories([]);
const snap = (
  transactions: Transaction[],
  over: Partial<Snapshot> = {},
): Snapshot => ({
  ...emptySnapshot(),
  accounts: [
    {
      name: "KBank",
      type: "bank",
      last4: "",
      statementDay: 0,
      note: "",
      closed: false,
    },
  ],
  transactions: [...transactions],
  ...over,
});
const yellow = [
  ...Array.from({ length: 5 }, () =>
    tx("Yellow Line Park & Ride", "Transport", "Public transit"),
  ),
  ...Array.from({ length: 2 }, () =>
    tx("Yellow Line Park & Ride", "Transport", "Parking"),
  ),
];
const shopee = [
  tx("Shopee", "Shopping", "Online"),
  tx("Shopee", "Shopping", "Online"),
  tx("Shopee", "Food"),
];

describe("one shop, its usual category (from the user's own history)", () => {
  it("keeps a shop's usual category and subcategory, whatever the AI guessed", () => {
    const c = categorize(
      snap(yellow),
      line("Yellow Line Park & Ride", "Transport", "Parking"),
      CATS,
    );
    expect(c).toMatchObject({
      action: "add",
      category: "Transport",
      subcategory: "Public transit",
      by: "history",
    });
  });

  it("puts a shop the user buys different things at under its usual category, as a guess", () => {
    const c = categorize(snap(shopee), line("SHOPEE"), CATS);
    expect(c).toMatchObject({
      action: "add",
      category: "Shopping",
      subcategory: "Online",
      by: "guess",
      also: ["Food"],
    });
    expect(shopHistory(shopee, "shopee", "expense")?.mixed).toBe(true);
    expect(describeMixedShops(snap(shopee))).toMatch(
      /Shopee: Shopping · Online ×2, Food ×1/,
    );
  });

  it("asks about a new shop as before", () => {
    expect(categorize(snap(shopee), line("Lazada"), CATS)).toMatchObject({
      action: "review",
    });
  });

  it("lists the guesses in the import summary", () => {
    const s = new Session(snap(shopee));
    const summary = s.importStatement(
      "KBank",
      [line("Shopee"), line("Shopee")],
      { fileName: "a.pdf", fileHash: "h" } as never,
    );
    expect(summary.guessed).toEqual([
      {
        merchant: "Shopee",
        category: "Shopping",
        lines: 2,
        amount: 120,
        other: ["Food"],
      },
    ]);
  });
});

describe("rules and shops that vary", () => {
  const rule = {
    pattern: "shopee",
    match: "contains",
    category: "Shopping",
    subcategory: "",
    merchant: "Shopee",
    type: "expense",
  };

  it("refuses a rule for a shop that has been in several categories, unless the user said always", () => {
    const s = new Session(snap(shopee));
    s.userText = "ใช่ เซฟเป็นกฎเลย";
    expect(runTool(s, "save_rule", rule, TODAY).content).toMatch(
      /Not saved: 'shopee' has been Shopping · Online ×2, Food ×1/,
    );
    expect(
      runTool(s, "save_rule", { ...rule, even_if_mixed: true }, TODAY).isError,
    ).toBe(false);
  });

  it("says when a correction goes against a rule, so the AI can ask: one-off, or turn the rule off", () => {
    const rules: Rule[] = [
      {
        pattern: "shopee",
        match: "contains",
        category: "Shopping",
        subcategory: "",
        merchant: "Shopee",
        type: "expense",
        createdAt: "",
        note: "",
        off: false,
      } as Rule,
    ];
    const s = new Session(snap(shopee.slice(0, 2), { rules }));
    const id = s.data.transactions[0].id;
    const none = {
      date: null,
      amount: null,
      type: null,
      subcategory: null,
      merchant: null,
      note: null,
      account: null,
      status: null,
    };
    const r = JSON.parse(
      runTool(s, "update_transaction", { ...none, id, category: "Food" }, TODAY)
        .content,
    );
    expect(r.rule_conflict).toMatchObject({
      pattern: "shopee",
      rule_category: "Shopping",
    });
    const same = JSON.parse(
      runTool(
        s,
        "update_transaction",
        {
          ...none,
          id: s.data.transactions[1].id,
          category: "Shopping",
          subcategory: "Gadgets",
        },
        TODAY,
      ).content,
    );
    expect(same.rule_conflict).toBeUndefined();
  });
});
