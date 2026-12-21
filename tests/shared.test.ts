import { describe, expect, it } from "vitest";
import { Categories } from "@/lib/finance/categories";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { buildContext } from "@/lib/finance/prompt";
import { monthTotals } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20";
const tx = (
  id: string,
  amount: number,
  category: string,
  type: "expense" | "income" = "expense",
): Transaction => ({
  id,
  date: "2026-12-10",
  amount,
  type,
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
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
  accounts: [
    { name: "Cash", type: "cash", last4: "", statementDay: 0, note: "" },
  ],
  ...over,
});
const kindOf = (c: string) => new Categories([]).kindOf(c);

describe("paybacks", () => {
  it("money back under a spending category lowers that spending and is not income", () => {
    const t = monthTotals(
      [
        tx("t1", 1196, "Food"),
        tx("t2", 598, "Food", "income"),
        tx("t3", 30000, "Salary", "income"),
      ],
      "2026-12",
      1,
      kindOf,
    );
    expect(t).toMatchObject({ spent: 598, income: 30000, paybacks: 598 });
    expect(t.byCategory).toEqual([{ category: "Food", amount: 598, count: 2 }]);
  });

  it("the AI can record a payback; spending in an income category is still refused", () => {
    const s = new Session(snap());
    const add = {
      date: TODAY,
      amount: 300,
      merchant: "",
      note: "เพื่อนโอนคืน",
      account: "Cash",
      subcategory: "",
      allow_duplicate: null,
    };
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, type: "income", category: "Food" },
        TODAY,
      ).isError,
    ).toBe(false);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, type: "expense", category: "Salary" },
        TODAY,
      ).isError,
    ).toBe(true);
  });
});

describe("shared money", () => {
  const dinner = () =>
    snap({
      transactions: [
        { ...tx("t_dinner", 1196, "Food"), subcategory: "Eating out" },
      ],
    });
  const record = (s: Session, over = {}) =>
    runTool(
      s,
      "record_shared",
      {
        person: "Aom",
        amount: 598,
        direction: "they_owe",
        description: "",
        date: "",
        transaction_id: "t_dinner",
        ...over,
      },
      TODAY,
    );
  const settle = (s: Session, id: string, over = {}) =>
    runTool(
      s,
      "settle_shared",
      {
        id,
        amount: 0,
        date: "",
        account: "",
        category: "",
        payback_transaction_id: "",
        ...over,
      },
      TODAY,
    );

  it("records who owes what, linked to the purchase", () => {
    const s = new Session(dinner());
    expect(record(s).isError).toBe(false);
    expect(s.data.shared[0]).toMatchObject({
      person: "Aom",
      amount: 598,
      direction: "they_owe",
      status: "open",
      transactionId: "t_dinner",
    });
    expect(record(s, { transaction_id: "t_nope" }).isError).toBe(true);
  });

  it("settling records the payback under the purchase's category, on the default account", () => {
    const s = new Session(dinner());
    record(s);
    expect(settle(s, s.data.shared[0].id).isError).toBe(false);
    expect(s.data.shared[0]).toMatchObject({ status: "settled" });
    expect(s.data.transactions.at(-1)).toMatchObject({
      type: "income",
      amount: 598,
      category: "Food",
      subcategory: "Eating out",
      account: "Cash",
    });
    expect(s.ops.filter((o) => o.kind === "add-shared")).toHaveLength(1); // the queued add was updated, not added twice
  });

  it("a part payment keeps the rest open; more than owed is refused", () => {
    const s = new Session(dinner());
    record(s);
    const id = s.data.shared[0].id;
    expect(settle(s, id, { amount: 1000 }).isError).toBe(true);
    settle(s, id, { amount: 200 });
    expect(s.data.shared[0]).toMatchObject({ status: "open", amount: 398 });
  });

  it("paying someone back is the user's own spending", () => {
    const s = new Session(snap());
    runTool(
      s,
      "record_shared",
      {
        person: "Mum",
        amount: 300,
        direction: "i_owe",
        description: "groceries",
        date: "",
        transaction_id: "",
      },
      TODAY,
    );
    expect(settle(s, s.data.shared[0].id).isError).toBe(true); // no purchase to take the category from
    settle(s, s.data.shared[0].id, { category: "Food" });
    expect(s.data.transactions.at(-1)).toMatchObject({
      type: "expense",
      amount: 300,
      category: "Food",
    });
  });

  it("money already in the sheet (a statement line) is linked, not recorded twice", () => {
    const s = new Session(
      snap({
        transactions: [
          tx("t_dinner", 1196, "Food"),
          tx("t_in", 598, "Food", "income"),
        ],
      }),
    );
    record(s);
    settle(s, s.data.shared[0].id, { payback_transaction_id: "t_in" });
    expect(s.data.transactions).toHaveLength(2);
    expect(s.data.shared[0].status).toBe("settled");
  });

  it("open items are in the AI's context; nothing is said when there are none", () => {
    const s = new Session(dinner());
    expect(buildContext(s.data, TODAY)).not.toContain("Shared money");
    record(s);
    expect(buildContext(s.data, TODAY)).toMatch(
      /Shared money, still open:\n- s_\w+: Aom owes the user ฿598/,
    );
  });
});
