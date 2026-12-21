import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/lib/finance/accounts";
import {
  Categories,
  DEFAULT_CATEGORIES,
  type CategoryRow,
} from "@/lib/finance/categories";
import {
  emptySnapshot,
  type Rule,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { findExactRule, findMatchingRule } from "@/lib/finance/notes";
import { buildContext } from "@/lib/finance/prompt";
import { monthTotals } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";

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
  accounts: [acct("Cash", { type: "cash" })],
  ...over,
});
const add = {
  date: TODAY,
  amount: 500,
  type: "expense",
  subcategory: "",
  merchant: "",
  note: "อาหารแมว",
  account: "Cash",
  allow_duplicate: null,
};
const edit = (s: Session, input: Record<string, unknown>) =>
  runTool(
    s,
    "edit_category",
    { subcategory: "", new_name: "", kind: "", ...input },
    TODAY,
  );

describe("editing categories by chat", () => {
  it("a new category can be used in the same reply", () => {
    const s = new Session(snap({ categories: [cat("Food")] }));
    expect(
      runTool(s, "add_transaction", { ...add, category: "Pets" }, TODAY)
        .isError,
    ).toBe(true);
    expect(
      edit(s, { action: "add", category: "Pets", kind: "expense" }).isError,
    ).toBe(false);
    const r = runTool(
      s,
      "add_transaction",
      { ...add, category: "pets" },
      TODAY,
    );
    expect(r.isError).toBe(false);
    expect(s.data.transactions[0].category).toBe("Pets");
    expect(s.ops.filter((o) => o.kind === "add-category")).toHaveLength(1);
    expect(s.notes).toContain("Category added: Pets");
  });

  it("an empty Categories tab gets the default list written before the first change", () => {
    const s = new Session(snap());
    edit(s, { action: "add", category: "Pets", kind: "expense" });
    const added = s.ops.filter((o) => o.kind === "add-category");
    expect(added).toHaveLength(DEFAULT_CATEGORIES.length + 1);
    expect(s.categories.find("Food")).toBe("Food"); // defaults still there
  });

  it("adds a subcategory under an existing category, and refuses doubles", () => {
    const s = new Session(snap({ categories: [cat("Food", "Delivery")] }));
    expect(
      edit(s, { action: "add", category: "food", subcategory: "Coffee" })
        .isError,
    ).toBe(false);
    expect(s.categories.subcategories("Food")).toEqual(["Delivery", "Coffee"]);
    expect(
      edit(s, { action: "add", category: "Food", subcategory: "coffee" })
        .isError,
    ).toBe(true);
    expect(edit(s, { action: "add", category: "Food" }).isError).toBe(true);
    expect(edit(s, { action: "add", category: "Total" }).isError).toBe(true);
  });

  it("rename moves past transactions, rules and the budget along, without receipts", async () => {
    const store = new MemoryStore(
      snap({
        categories: [
          cat("Food", "Delivery"),
          cat("Food", "Snacks"),
          cat("Shopping"),
        ],
        transactions: [
          tx("t_1"),
          tx("t_2", { subcategory: "Delivery" }),
          tx("t_3", { category: "Shopping" }),
        ],
        rules: [rule("ข้าว"), rule("Lazada", { category: "Shopping" })],
        budgets: [{ category: "Food", amount: 6000, note: "" }],
      }),
    );
    const s = new Session(await store.load());
    const r = edit(s, {
      action: "rename",
      category: "Food",
      new_name: "Meals",
    });
    expect(r.isError).toBe(false);
    expect(s.receipts).toHaveLength(0);
    expect(s.notes[0]).toBe(
      "Renamed Food → Meals (2 transactions, 1 rule, its budget updated)",
    );
    await store.commit(s.ops);
    const after = await store.load();
    expect(after.categories.map((c) => c.category)).toEqual([
      "Meals",
      "Meals",
      "Shopping",
    ]);
    expect(after.transactions.map((t) => t.category)).toEqual([
      "Meals",
      "Meals",
      "Shopping",
    ]);
    expect(after.transactions[1].subcategory).toBe("Delivery");
    expect(after.rules.map((x) => x.category)).toEqual(["Meals", "Shopping"]);
    expect(after.budgets).toEqual([
      { category: "Meals", amount: 6000, note: "" },
    ]);
  });

  it("rename of a subcategory, and refusals: Transfer, a name that exists, an unknown one", () => {
    const s = new Session(
      snap({
        categories: [cat("Food", "Delivery"), cat("Shopping")],
        transactions: [tx("t_1", { subcategory: "Delivery" }), tx("t_2")],
      }),
    );
    expect(
      edit(s, {
        action: "rename",
        category: "Food",
        subcategory: "delivery",
        new_name: "Grab Food",
      }).isError,
    ).toBe(false);
    expect(s.data.transactions.map((t) => t.subcategory)).toEqual([
      "Grab Food",
      "",
    ]);
    expect(s.categories.subcategories("Food")).toEqual(["Grab Food"]);
    expect(
      edit(s, { action: "rename", category: "Transfer", new_name: "Moves" })
        .isError,
    ).toBe(true);
    expect(
      edit(s, { action: "rename", category: "Food", new_name: "shopping" })
        .isError,
    ).toBe(true);
    expect(
      edit(s, { action: "rename", category: "Pets", new_name: "Animals" })
        .isError,
    ).toBe(true);
    // Changing only the case is fine.
    expect(
      edit(s, { action: "rename", category: "Shopping", new_name: "SHOPPING" })
        .isError,
    ).toBe(false);
  });

  it("a hidden category keeps old entries and totals but can't be used for new ones", () => {
    const s = new Session(
      snap({
        categories: [
          cat("Food"),
          cat("Gym", "Membership"),
          cat("Salary", "", "income"),
        ],
        transactions: [
          tx("t_1", { category: "Gym", subcategory: "Membership" }),
        ],
      }),
    );
    expect(edit(s, { action: "hide", category: "Gym" }).isError).toBe(false);
    expect(
      runTool(s, "add_transaction", { ...add, category: "Gym" }, TODAY).isError,
    ).toBe(true);
    const cats = s.categories;
    expect(cats.names).not.toContain("Gym");
    expect(cats.describe()).toContain(
      "Hidden by the user (old entries only, not for new ones): Gym",
    );
    expect(
      monthTotals(s.data.transactions, "2026-12", 1, (c) => cats.kindOf(c))
        .spent,
    ).toBe(100);
    // Asking to add it again shows it again.
    expect(edit(s, { action: "add", category: "gym" }).isError).toBe(false);
    expect(
      runTool(s, "add_transaction", { ...add, category: "Gym" }, TODAY).isError,
    ).toBe(false);
    // The last spending category can't be hidden.
    expect(edit(s, { action: "hide", category: "Gym" }).isError).toBe(false);
    expect(edit(s, { action: "hide", category: "Food" }).isError).toBe(true);
  });

  it("hides one subcategory", () => {
    const s = new Session(
      snap({ categories: [cat("Food", "Delivery"), cat("Food", "Snacks")] }),
    );
    expect(
      edit(s, { action: "hide", category: "Food", subcategory: "Snacks" })
        .isError,
    ).toBe(false);
    expect(s.categories.subcategories("Food")).toEqual(["Delivery"]);
    const r = runTool(
      s,
      "add_transaction",
      { ...add, category: "Food", subcategory: "Snacks" },
      TODAY,
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("hid");
    expect(
      edit(s, { action: "unhide", category: "Food", subcategory: "snacks" })
        .isError,
    ).toBe(false);
    expect(s.categories.subcategories("Food")).toEqual(["Delivery", "Snacks"]);
  });

  it("Transfer can't be hidden, even by hand in the sheet", () => {
    const s = new Session(snap({ categories: [cat("Food")] }));
    expect(edit(s, { action: "hide", category: "Transfer" }).isError).toBe(
      true,
    );
    const c = new Categories([
      cat("Food"),
      { ...cat("Transfer", "", "transfer"), hidden: true },
    ]);
    expect(c.names).toContain("Transfer");
  });
});

describe("turning rules off", () => {
  it("an off rule stays in the sheet but isn't used; saving it again turns it on", () => {
    const s = new Session(
      snap({
        categories: [cat("Food"), cat("Shopping")],
        rules: [
          rule("ข้าว"),
          rule("LAZADA", { match: "contains", category: "Shopping" }),
        ],
      }),
    );
    expect(
      runTool(s, "switch_rule", { pattern: "ข้าว", on: false }, TODAY).isError,
    ).toBe(false);
    expect(
      runTool(s, "switch_rule", { pattern: "lazada", on: false }, TODAY)
        .isError,
    ).toBe(false);
    expect(findExactRule("ข้าว", s.data.rules)).toBeUndefined();
    expect(findMatchingRule("LAZADA BANGKOK", s.data.rules)).toBeUndefined();
    expect(s.data.rules).toHaveLength(2);
    expect(s.notes).toEqual(["Rule off: “ข้าว”", "Rule off: “LAZADA”"]);
    expect(buildContext(s.data, TODAY)).toContain(
      'Rules the user turned off (not used): "ข้าว", "LAZADA"',
    );
    expect(
      runTool(s, "switch_rule", { pattern: "กาแฟ", on: false }, TODAY).isError,
    ).toBe(true);

    s.userText = "ใช่ จำไว้";
    expect(
      runTool(
        s,
        "save_rule",
        {
          pattern: "ข้าว",
          match: "exact",
          category: "Food",
          subcategory: "",
          merchant: "",
          type: "expense",
        },
        TODAY,
      ).isError,
    ).toBe(false);
    expect(findExactRule("ข้าว", s.data.rules)).toBeDefined();
  });
});

describe("closing accounts", () => {
  it("a closed account can't take new entries, but stays for old ones and statements", () => {
    const s = new Session(
      snap({
        categories: [cat("Food")],
        accounts: [
          acct("Cash", { type: "cash" }),
          acct("KBank", { last4: "1234" }),
        ],
        transactions: [tx("t_1", { account: "KBank" })],
      }),
    );
    expect(
      runTool(s, "close_account", { name: "kbank", closed: true }, TODAY)
        .isError,
    ).toBe(false);
    expect(s.notes).toEqual(["Account closed: KBank"]);
    const r = runTool(
      s,
      "add_transaction",
      { ...add, category: "Food", account: "KBank" },
      TODAY,
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("closed");
    expect(s.resolveAccount("KBank")).toEqual({ name: "KBank" }); // old statements can still be imported
    expect(buildContext(s.data, TODAY)).toContain(
      "CLOSED: not for new entries",
    );
    // A new account at the same bank is no longer a "twin" of the closed one.
    const saved = runTool(
      s,
      "save_account",
      {
        name: "Kasikorn savings",
        type: "bank",
        last4: "",
        statement_day: 0,
        note: "",
      },
      TODAY,
    );
    expect(saved.isError).toBe(false);
    // Saving the closed account's details again keeps it closed.
    runTool(
      s,
      "save_account",
      {
        name: "KBank",
        type: "bank",
        last4: "1234",
        statement_day: 0,
        note: "old",
      },
      TODAY,
    );
    expect(s.data.accounts.find((a) => a.name === "KBank")?.closed).toBe(true);
    expect(
      runTool(s, "close_account", { name: "KBank", closed: false }, TODAY)
        .isError,
    ).toBe(false);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, category: "Food", account: "KBank" },
        TODAY,
      ).isError,
    ).toBe(false);
  });

  it("the default account can't be closed until another is the default", () => {
    const s = new Session(
      snap({
        accounts: [acct("Cash", { type: "cash" }), acct("KBank")],
        memory: [{ key: "default_account", value: "KBank", updatedAt: "" }],
      }),
    );
    expect(
      runTool(s, "close_account", { name: "KBank", closed: true }, TODAY)
        .isError,
    ).toBe(true);
    runTool(s, "save_memory", { key: "default_account", value: "Cash" }, TODAY);
    expect(
      runTool(s, "close_account", { name: "KBank", closed: true }, TODAY)
        .isError,
    ).toBe(false);
    expect(
      runTool(
        s,
        "save_memory",
        { key: "default_account", value: "KBank" },
        TODAY,
      ).isError,
    ).toBe(true);
  });
});

describe("renaming accounts", () => {
  it("renames everywhere: transactions, review items, imports and the default", async () => {
    const store = new MemoryStore(
      snap({
        accounts: [acct("Cash", { type: "cash" }), acct("Kbank make")],
        memory: [
          { key: "default_account", value: "Kbank make", updatedAt: "" },
        ],
        transactions: [tx("t_1", { account: "Kbank make" }), tx("t_2")],
        reviews: [
          {
            id: "r_1",
            date: TODAY,
            amount: 10,
            description: "X",
            account: "Kbank make",
            question: "?",
            status: "open",
            createdAt: "",
            resolvedAt: "",
            type: "expense",
            ref: "",
            source: "statement",
          },
        ],
        imports: [
          {
            account: "Kbank make",
            month: "2026-11",
            fileName: "nov.pdf",
            fileHash: "h1",
            rowsAdded: 3,
            rowsSkipped: 0,
            importedAt: "",
          },
        ],
      }),
    );
    const s = new Session(await store.load());
    const r = runTool(
      s,
      "rename_account",
      { name: "kbank make", new_name: "MAKE by KBank" },
      TODAY,
    );
    expect(r.isError).toBe(false);
    expect(s.receipts).toEqual([]);
    expect(s.notes).toEqual([
      "Renamed account Kbank make → MAKE by KBank (1 transaction, the default account updated)",
    ]);
    await store.commit(s.ops);
    const after = await store.load();
    expect(after.accounts.map((a) => a.name)).toEqual([
      "Cash",
      "MAKE by KBank",
    ]);
    expect(after.transactions.map((t) => t.account)).toEqual([
      "MAKE by KBank",
      "Cash",
    ]);
    expect(after.reviews[0].account).toBe("MAKE by KBank");
    expect(after.imports[0].account).toBe("MAKE by KBank");
    expect(after.memory.find((m) => m.key === "default_account")?.value).toBe(
      "MAKE by KBank",
    );
  });

  it("refuses a name another account already has", () => {
    const s = new Session(
      snap({ accounts: [acct("Cash", { type: "cash" }), acct("KBank")] }),
    );
    expect(
      runTool(s, "rename_account", { name: "KBank", new_name: "cash" }, TODAY)
        .isError,
    ).toBe(true);
    expect(
      runTool(s, "rename_account", { name: "KBank", new_name: "KBANK" }, TODAY)
        .isError,
    ).toBe(false); // case only
  });
});

describe("the first account", () => {
  it("becomes the default account in code, not only when the AI remembers to", () => {
    const s = new Session({ ...emptySnapshot(), categories: [cat("Food")] });
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, category: "Food", account: "Kbank make" },
        TODAY,
      ).isError,
    ).toBe(false);
    expect(s.defaultAccount).toBe("Kbank make");
    expect(s.data.accounts.map((a) => a.name)).toEqual(["Kbank make"]);
  });

  it("doesn't replace a default the user already has", () => {
    const s = new Session({
      ...emptySnapshot(),
      categories: [cat("Food")],
      memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
    });
    runTool(
      s,
      "add_transaction",
      { ...add, category: "Food", account: "Cash" },
      TODAY,
    );
    expect(s.defaultAccount).toBe("Cash");
  });
});
