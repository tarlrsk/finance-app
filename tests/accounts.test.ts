import { describe, expect, it } from "vitest";
import { Accounts, guessType, type AccountRow } from "@/lib/finance/accounts";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { buildContext } from "@/lib/finance/prompt";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-19";
const acct = (name: string, over: Partial<AccountRow> = {}): AccountRow => ({
  name,
  type: "other",
  last4: "",
  statementDay: 0,
  note: "",
  ...over,
});
const tx = (account: string, over: Partial<Transaction> = {}): Transaction => ({
  id: `t_${account}`,
  date: "2026-12-01",
  amount: 60,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "ข้าว",
  account,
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
const add = {
  date: TODAY,
  amount: 60,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "ข้าว",
  allow_duplicate: null,
};

describe("Accounts tab", () => {
  const list = new Accounts([
    acct("KBank", { type: "bank", last4: "1234" }),
    acct("KTC card", { type: "card", last4: "1111" }),
  ]);

  it("finds an account by its exact name or its last 4 digits", () => {
    expect(list.find(" kbank ")?.name).toBe("KBank");
    expect(list.find("KTC 1111")?.name).toBe("KTC card");
    expect(list.find("xxxx-xxxx-xxxx-1111")?.name).toBe("KTC card");
    expect(list.find("Kasikorn")?.name).toBe("KBank"); // a nickname of the same bank
    expect(list.find("SCB")).toBeUndefined();
  });

  it("knows Thai bank nicknames, and keeps cards apart from bank accounts", () => {
    const one = new Accounts([
      acct("KBank", { type: "bank" }),
      acct("KTC card", { type: "card" }),
    ]);
    expect(
      ["กสิกร", "Kasikorn", "ธนาคารกสิกรไทย"].map((n) => one.find(n)?.name),
    ).toEqual(["KBank", "KBank", "KBank"]);
    expect(one.find("บัตรกสิกร")).toBeUndefined(); // a card, not the savings account
    expect(one.find("เคทีซี")?.name).toBe("KTC card");
    expect(one.find("กรุงไทย")).toBeUndefined();
    const two = new Accounts([
      acct("KBank", { type: "bank" }),
      acct("KBank savings", { type: "bank" }),
    ]);
    expect(two.find("กสิกร")).toBeUndefined(); // ambiguous: the AI asks
  });

  it("refuses a second name for the same bank account, unless the last 4 digits differ", () => {
    const s = new Session(
      snap({ accounts: [acct("KBank", { type: "bank", last4: "1234" })] }),
    );
    const add = (name: string, last4 = "") =>
      runTool(
        s,
        "save_account",
        { name, type: "bank", last4, statement_day: 0, note: "" },
        TODAY,
      );
    expect(add("Kasikorn").isError).toBe(true);
    expect(add("กสิกร", "1234").isError).toBe(true);
    expect(add("KBank savings", "5678").isError).toBe(false);
    expect(add("SCB").isError).toBe(false);
  });

  it("guesses the type of accounts that were only used by name", () => {
    expect(
      ["Cash", "KBank", "KTC card", "TrueMoney", "Mum"].map(guessType),
    ).toEqual(["cash", "bank", "card", "wallet", "other"]);
  });

  it("an existing sheet gets its accounts from the ones already used, once", () => {
    const s = new Session(
      snap({
        transactions: [
          tx("KBank"),
          tx("kbank", { id: "t2" }),
          tx("Cash", { id: "t3" }),
        ],
        memory: [{ key: "default_account", value: "KBank", updatedAt: "" }],
      }),
    );
    expect(s.data.accounts.map((a) => [a.name, a.type])).toEqual([
      ["KBank", "bank"],
      ["Cash", "cash"],
    ]);
    expect(
      new Session(
        snap({ accounts: [acct("KBank")], transactions: [tx("Cash")] }),
      ).data.accounts,
    ).toHaveLength(1);
  });

  it("notes use the exact account name; an unknown one is refused with the list", () => {
    const s = new Session(
      snap({ accounts: [acct("KBank", { last4: "1234" }), acct("Cash")] }),
    );
    expect(
      runTool(s, "add_transaction", { ...add, account: "kbank 1234" }, TODAY)
        .isError,
    ).toBe(false);
    expect(s.data.transactions[0].account).toBe("KBank");
    const r = runTool(s, "add_transaction", { ...add, account: "SCB" }, TODAY);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("KBank, Cash");
  });

  it("a brand-new user's first account is added when the first entry is saved, not before", () => {
    const s = new Session(snap());
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, account: "Cash", category: "Nope" },
        TODAY,
      ).isError,
    ).toBe(true);
    expect(s.data.accounts).toHaveLength(0);
    runTool(s, "add_transaction", { ...add, account: "Cash" }, TODAY);
    expect(s.data.accounts).toMatchObject([{ name: "Cash", type: "cash" }]);
  });

  it("save_account adds and updates; the same card under two names is refused", () => {
    const s = new Session(snap({ accounts: [acct("KBank", { row: 2 })] }));
    const card = {
      name: "KTC card",
      type: "card",
      last4: "1111",
      statement_day: 21,
      note: "",
    };
    expect(runTool(s, "save_account", card, TODAY).isError).toBe(false);
    expect(
      runTool(s, "save_account", { ...card, note: "main card" }, TODAY).isError,
    ).toBe(false);
    expect(s.ops.filter((o) => o.kind === "add-account")).toHaveLength(1); // the queued add was updated
    expect(
      runTool(s, "save_account", { ...card, name: "KTC" }, TODAY).isError,
    ).toBe(true);
    expect(
      runTool(s, "save_account", { ...card, last4: "11" }, TODAY).isError,
    ).toBe(true);
    runTool(
      s,
      "save_account",
      {
        name: "kbank",
        type: "bank",
        last4: "1234",
        statement_day: 0,
        note: "",
      },
      TODAY,
    );
    expect(s.ops.at(-1)).toMatchObject({
      kind: "update-account",
      account: { name: "KBank", type: "bank", row: 2 },
    });
  });

  it("statements are imported under the account with the same last 4", () => {
    const s = new Session(
      snap({ accounts: [acct("KTC card", { type: "card", last4: "1111" })] }),
    );
    s.statement = { fileName: "nov.pdf", fileHash: "a".repeat(64) };
    const line = {
      date: "2026-11-02",
      amount: 99,
      type: "expense",
      description: "SHOP",
      ref: "",
      category: "Shopping",
      subcategory: "",
      merchant: "",
      question: "",
    };
    expect(
      runTool(
        s,
        "import_statement",
        { account: "KTC 1111", lines: [line] },
        TODAY,
      ).isError,
    ).toBe(false);
    expect(s.data.transactions[0].account).toBe("KTC card");
  });

  it("the default account must be one of the accounts", () => {
    const s = new Session(snap({ accounts: [acct("KBank")] }));
    expect(
      runTool(s, "save_memory", { key: "default_account", value: "SCB" }, TODAY)
        .isError,
    ).toBe(true);
    runTool(
      s,
      "save_memory",
      { key: "default_account", value: "kbank" },
      TODAY,
    );
    expect(s.defaultAccount).toBe("KBank");
  });

  it("the AI sees the accounts with their details and how far statements go", () => {
    const ctx = buildContext(
      snap({
        accounts: [
          acct("KTC card", { type: "card", last4: "1111", statementDay: 21 }),
        ],
        imports: [
          {
            account: "KTC card",
            month: "2026-10",
            fileName: "",
            fileHash: "",
            rowsAdded: 0,
            rowsSkipped: 0,
            importedAt: "",
          },
          {
            account: "KTC card",
            month: "2026-11",
            fileName: "",
            fileHash: "",
            rowsAdded: 0,
            rowsSkipped: 0,
            importedAt: "",
          },
        ],
      }),
      TODAY,
    );
    expect(ctx).toContain(
      "- KTC card (card, last 4: 1111, statement closes on day 21, statements imported up to 2026-11)",
    );
  });
});

describe("settings by chat", () => {
  it("with auto-save rules off, code refuses a rule the user didn't ask for", () => {
    const s = new Session(
      snap({ memory: [{ key: "auto_rules", value: "off", updatedAt: "" }] }),
    );
    const rule = {
      pattern: "กาแฟ",
      match: "exact",
      category: "Food",
      subcategory: "",
      merchant: "",
      type: "expense",
    };
    s.userText = "กาแฟ 45";
    expect(runTool(s, "save_rule", rule, TODAY).isError).toBe(true);
    s.userText = "ใช่ เซฟเป็นกฎเลย";
    expect(runTool(s, "save_rule", rule, TODAY).isError).toBe(false);
  });

  it("auto-save rules: on by default, off makes the AI ask first", () => {
    expect(buildContext(snap(), TODAY)).toContain("Auto-save rules: on.");
    const s = new Session(snap());
    expect(
      runTool(s, "save_memory", { key: "auto_rules", value: "maybe" }, TODAY)
        .isError,
    ).toBe(true);
    runTool(s, "save_memory", { key: "auto_rules", value: "off" }, TODAY);
    expect(buildContext(s.data, TODAY)).toContain(
      "Auto-save rules: off (ask before saving a rule).",
    );
  });

  it("the user's own instructions are given to the AI, and not listed as ordinary memory", () => {
    const s = new Session(snap());
    runTool(
      s,
      "save_memory",
      {
        key: "instructions",
        value: "Always reply in English. No advice unless I ask.",
      },
      TODAY,
    );
    const ctx = buildContext(s.data, TODAY);
    expect(ctx).toMatch(
      /The user's own instructions .*\nAlways reply in English\. No advice unless I ask\./,
    );
    expect(ctx).toContain(
      "Other memory (facts like goals or debts; the settings above are saved separately): none yet.",
    );
  });
});

describe("the context the AI reads", () => {
  it("says the default account is saved, and saving the same value again writes nothing", () => {
    const s = new Session(
      snap({
        memory: [
          { key: "default_account", value: "KBank", updatedAt: "", row: 2 },
        ],
        accounts: [acct("KBank")],
      }),
    );
    expect(buildContext(s.data, TODAY)).toContain(
      "Default account: KBank (saved).",
    );
    expect(
      runTool(
        s,
        "save_memory",
        { key: "default_account", value: "KBank" },
        TODAY,
      ).isError,
    ).toBe(false);
    expect(s.ops).toEqual([]);
  });
});
