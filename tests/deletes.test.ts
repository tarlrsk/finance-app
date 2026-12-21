import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountRow } from "@/lib/finance/accounts";
import type { CategoryRow } from "@/lib/finance/categories";
import {
  emptySnapshot,
  type Rule,
  type Snapshot,
  type Transaction,
  type WriteOp,
} from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { confirmsDelete, runTool } from "@/lib/finance/tools";

vi.mock("server-only", () => ({}));
const { SheetStore } = await import("@/lib/server/sheet-store");

const TODAY = "2026-12-19";
const cat = (
  category: string,
  subcategory = "",
  kind: CategoryRow["kind"] = "expense",
): CategoryRow => ({ category, subcategory, kind, note: "" });
const acct = (name: string, over: Partial<AccountRow> = {}): AccountRow => ({
  name,
  type: "bank",
  last4: "",
  statementDay: 0,
  note: "",
  ...over,
});
const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  date: "2026-12-05",
  amount: 100,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "ข้าว",
  account: "Cash",
  description: "",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  ...over,
});
const rule = (pattern: string, over: Partial<Rule> = {}): Rule => ({
  pattern,
  match: "exact",
  category: "Food",
  subcategory: "",
  merchant: "",
  type: "expense",
  createdAt: "",
  note: "",
  ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  categories: [cat("Food", "Delivery"), cat("Snacks"), cat("Shopping")],
  accounts: [acct("Cash", { type: "cash" }), acct("KBank")],
  memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
  ...over,
});
const del = (
  s: Session,
  what: string,
  items: string[],
  over: Record<string, unknown> = {},
) =>
  runTool(
    s,
    "delete_rows",
    { what, items, move_to: "", with_transactions: false, ...over },
    TODAY,
  );
const deletes = (s: Session) =>
  s.ops.filter(
    (o): o is Extract<WriteOp, { kind: "delete" }> => o.kind === "delete",
  );

describe("what counts as the user's yes", () => {
  it.each([
    "ใช่",
    "ใช่ ลบเลย",
    "ได้เลย",
    "ok",
    "Yes please",
    "ครับ",
    "go ahead",
    "ลบค่าข้าวเมื่อวานได้เลย",
  ])("%s = yes", (t) => {
    expect(confirmsDelete(t)).toBe(true);
  });
  it.each([
    "ลบค่าข้าวเมื่อวาน",
    "ไม่ใช่",
    "ไม่ต้องลบ",
    "no",
    "wait",
    "อย่าลบนะ",
    "delete the coffee one",
  ])("%s = not yet", (t) => {
    expect(confirmsDelete(t)).toBe(false);
  });
});

describe("deleting transactions", () => {
  it("undoing what the previous reply saved needs no question", () => {
    const s = new Session(snap({ transactions: [tx("t_1", { row: 2 })] }));
    s.justSaved.add("t_1");
    s.userText = "ลบอันเมื่อกี้";
    expect(del(s, "transaction", ["t_1"]).isError).toBe(false);
    expect(s.data.transactions).toHaveLength(0);
    expect(deletes(s)).toEqual([
      { kind: "delete", tab: "Transactions", row: 2, key: ["t_1"] },
    ]);
    expect(s.receipts[0]).toMatchObject({ id: "t_1", action: "deleted" });
  });

  it("anything older needs the user's yes first", () => {
    const s = new Session(snap({ transactions: [tx("t_1", { row: 2 })] }));
    s.userText = "ลบค่าข้าวเมื่อวาน";
    const r = del(s, "transaction", ["t_1"]);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("confirm");
    expect(s.data.transactions).toHaveLength(1);
    expect(s.ops).toEqual([]);
    s.userText = "ใช่";
    expect(del(s, "transaction", ["t_1"]).isError).toBe(false);
    expect(s.data.transactions).toHaveLength(0);
  });

  it("several just-saved items still need a yes", () => {
    const s = new Session(snap({ transactions: [tx("t_1"), tx("t_2")] }));
    s.justSaved = new Set(["t_1", "t_2"]);
    s.userText = "ลบทั้งสองอัน";
    expect(del(s, "transaction", ["t_1", "t_2"]).isError).toBe(true);
  });

  it("one added in this reply just isn't written", () => {
    const s = new Session(snap());
    const t = s.addTransaction({
      date: TODAY,
      amount: 60,
      type: "expense",
      category: "Food",
      merchant: "",
      note: "ข้าว",
      account: "Cash",
    });
    expect(del(s, "transaction", [t.id]).isError).toBe(false);
    expect(s.ops).toEqual([]);
    expect(s.receipts).toEqual([]);
  });

  it("all or nothing: an unknown id deletes nothing", () => {
    const s = new Session(snap({ transactions: [tx("t_1")] }));
    s.userText = "ใช่";
    expect(del(s, "transaction", ["t_1", "t_nope"]).isError).toBe(true);
    expect(s.data.transactions).toHaveLength(1);
  });
});

describe("deleting categories and accounts", () => {
  it("a category in use needs move_to or with_transactions", () => {
    const s = new Session(
      snap({ transactions: [tx("t_1", { category: "Snacks" })] }),
    );
    s.userText = "ลบหมวด Snacks ได้เลย";
    const r = del(s, "category", ["Snacks"]);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("move_to");
  });

  it("merging: delete Snacks with move_to Food moves transactions, rules and the budget", async () => {
    const store = new MemoryStore(
      snap({
        transactions: [tx("t_1", { category: "Snacks" }), tx("t_2")],
        rules: [rule("ขนม", { category: "Snacks" })],
        budgets: [{ category: "Snacks", amount: 1000, note: "" }],
      }),
    );
    const s = new Session(await store.load());
    s.userText = "รวมหมวด Snacks เข้ากับ Food ได้เลย";
    expect(del(s, "category", ["Snacks"], { move_to: "Food" }).isError).toBe(
      false,
    );
    expect(s.notes[0]).toBe(
      "Deleted category Snacks (1 transaction moved to Food, 1 rule now → Food, its budget moved to Food)",
    );
    await store.commit(s.ops);
    const after = await store.load();
    expect(after.categories.map((c) => c.category)).toEqual([
      "Food",
      "Shopping",
    ]);
    expect(after.transactions.map((t) => t.category)).toEqual(["Food", "Food"]);
    expect(after.rules[0].category).toBe("Food");
    expect(after.budgets).toEqual([
      { category: "Food", amount: 1000, note: "" },
    ]);
  });

  it("with_transactions deletes them too, without a receipt for each", () => {
    const s = new Session(
      snap({
        transactions: [
          tx("t_1", { category: "Snacks" }),
          tx("t_2", { category: "Snacks" }),
        ],
      }),
    );
    s.userText = "ใช่ ลบหมดเลย";
    expect(
      del(s, "category", ["Snacks"], { with_transactions: true }).isError,
    ).toBe(false);
    expect(s.data.transactions).toHaveLength(0);
    expect(s.receipts).toEqual([]);
    expect(s.notes[0]).toContain("2 transactions deleted");
  });

  it("a subcategory: its transactions keep the category; the category stays", () => {
    const s = new Session(
      snap({
        categories: [cat("Food", "Delivery")],
        transactions: [tx("t_1", { subcategory: "Delivery" })],
      }),
    );
    s.userText = "ok";
    expect(del(s, "category", ["Food > Delivery"]).isError).toBe(false);
    expect(s.data.transactions[0]).toMatchObject({
      category: "Food",
      subcategory: "",
    });
    expect(s.categories.find("Food")).toBe("Food");
    expect(s.data.categories).toEqual([
      expect.objectContaining({ category: "Food", subcategory: "" }),
    ]);
  });

  it("deleting a category renamed in the same reply names the row as it was loaded", () => {
    const s = new Session(
      snap({ categories: [cat("Food"), { ...cat("Snacks"), row: 3 }] }),
    );
    runTool(
      s,
      "edit_category",
      {
        action: "rename",
        category: "Snacks",
        subcategory: "",
        new_name: "Treats",
        kind: "",
      },
      TODAY,
    );
    s.userText = "ใช่";
    expect(del(s, "category", ["Treats"]).isError).toBe(false);
    expect(deletes(s)).toEqual([
      { kind: "delete", tab: "Categories", row: 3, key: ["Snacks", ""] },
    ]);
    expect(s.ops.some((o) => o.kind === "update-category")).toBe(false);
  });

  it("Transfer and the last spending category can't be deleted", () => {
    const s = new Session(
      snap({ categories: [cat("Food"), cat("Salary", "", "income")] }),
    );
    s.userText = "ใช่";
    expect(del(s, "category", ["Transfer"]).isError).toBe(true);
    expect(del(s, "category", ["Food"]).isError).toBe(true);
  });

  it("an account in use: move_to another; the default can't be deleted", () => {
    const s = new Session(
      snap({ transactions: [tx("t_1", { account: "KBank" })] }),
    );
    s.userText = "ได้เลย";
    expect(del(s, "account", ["KBank"]).isError).toBe(true);
    expect(del(s, "account", ["Cash"]).isError).toBe(true); // default
    expect(del(s, "account", ["KBank"], { move_to: "Cash" }).isError).toBe(
      false,
    );
    expect(s.data.transactions[0].account).toBe("Cash");
    expect(s.data.accounts.map((a) => a.name)).toEqual(["Cash"]);
  });
});

describe("deleting other rows", () => {
  it("rules, budgets, memory, review and shared items", async () => {
    const store = new MemoryStore(
      snap({
        rules: [rule("ข้าว")],
        budgets: [{ category: "Food", amount: 6000, note: "" }],
        memory: [
          { key: "default_account", value: "Cash", updatedAt: "" },
          { key: "goal_japan", value: "50k", updatedAt: "" },
        ],
        reviews: [
          {
            id: "r_1",
            date: TODAY,
            amount: 10,
            description: "X",
            account: "Cash",
            question: "?",
            status: "open",
            createdAt: "",
            resolvedAt: "",
            type: "expense",
            ref: "",
            source: "statement",
          },
        ],
        shared: [
          {
            id: "s_1",
            date: TODAY,
            person: "Aom",
            description: "",
            amount: 100,
            direction: "they_owe",
            status: "open",
            settledAt: "",
            transactionId: "",
            createdAt: "",
          },
        ],
      }),
    );
    const s = new Session(await store.load());
    s.userText = "ใช่ ลบเลย";
    for (const [what, item] of [
      ["rule", "ข้าว"],
      ["budget", "Food"],
      ["memory", "goal_japan"],
      ["review", "r_1"],
      ["shared", "s_1"],
    ]) {
      expect(del(s, what, [item]).isError, what).toBe(false);
    }
    await store.commit(s.ops);
    const after = await store.load();
    expect([after.rules, after.budgets, after.reviews, after.shared]).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(after.memory.map((m) => m.key)).toEqual(["default_account"]);
  });
});

describe("the sheet store", () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeSheet(rows: Record<string, unknown[][]>) {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = decodeURIComponent(String(url));
        const json = (b: unknown) =>
          new Response(JSON.stringify(b), { status: 200 });
        if (init?.method === "POST") {
          posts.push({ url: u, body: JSON.parse(String(init.body)) });
          return json({});
        }
        if (u.includes("fields=sheets.properties"))
          return json({
            sheets: [
              { properties: { sheetId: 11, title: "Transactions" } },
              { properties: { sheetId: 22, title: "Rules" } },
            ],
          });
        const ranges = [...u.matchAll(/ranges=([^&]+)/g)].map((m) =>
          m[1].replace(/\+/g, " "),
        );
        return json({
          valueRanges: ranges.map((r) => ({ values: rows[r] ?? [] })),
        });
      }),
    );
    return posts;
  }

  it("checks each row again, then deletes bottom row first after the other writes", async () => {
    const posts = fakeSheet({
      "'Transactions'!A3:A3": [["t_1"]],
      "'Transactions'!A7:A7": [["t_2"]],
      "'Rules'!A4:A4": [["ข้าว"]],
    });
    await new SheetStore("token", "sheet").commit([
      { kind: "delete", tab: "Transactions", row: 3, key: ["t_1"] },
      { kind: "delete", tab: "Rules", row: 4, key: ["ข้าว"] },
      { kind: "delete", tab: "Transactions", row: 7, key: ["t_2"] },
    ]);
    expect(posts).toHaveLength(1);
    const requests = (
      posts[0].body as {
        requests: {
          deleteDimension: { range: { sheetId: number; startIndex: number } };
        }[];
      }
    ).requests;
    expect(
      requests.map((r) => [
        r.deleteDimension.range.sheetId,
        r.deleteDimension.range.startIndex,
      ]),
    ).toEqual([
      [11, 6],
      [22, 3],
      [11, 2],
    ]);
  });

  it("writes nothing when a row no longer holds what was loaded", async () => {
    const posts = fakeSheet({ "'Transactions'!A3:A3": [["t_other"]] });
    await expect(
      new SheetStore("token", "sheet").commit([
        { kind: "add-memory", entry: { key: "k", value: "v", updatedAt: "" } },
        { kind: "delete", tab: "Transactions", row: 3, key: ["t_1"] },
      ]),
    ).rejects.toThrow("changed");
    expect(posts).toEqual([]);
  });
});
