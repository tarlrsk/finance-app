import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import { addDays, fromSheetSerial } from "@/lib/finance/dates";
import {
  emptySnapshot,
  type Rule,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import {
  findExactRule,
  findMatchingRule,
  parseQuickNote,
  clearRoute,
} from "@/lib/finance/notes";
import { monthTotals, searchTransactions } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";
import { checkTabs, TABS } from "@/lib/sheet-schema";

const TODAY = "2026-12-19";

const rule = (
  pattern: string,
  category: string,
  match: Rule["match"] = "exact",
): Rule => ({
  pattern,
  match,
  category,
  subcategory: "",
  merchant: "",
  type: "expense",
  createdAt: "",
  note: "",
});

const tx = (over: Partial<Transaction>): Transaction => ({
  id: "t_1",
  date: TODAY,
  amount: 100,
  type: "expense",
  category: "Food",
  merchant: "",
  note: "",
  account: "Cash",
  source: "note",
  statementRef: "",
  createdAt: `${TODAY} 10:00:00`,
  updatedAt: `${TODAY} 10:00:00`,
  status: "active",
  subcategory: "",
  description: "",
  ...over,
});

describe("quick notes", () => {
  it.each([
    ["ข้าว 60", { label: "ข้าว", amount: 60, date: TODAY }],
    ["กาแฟ ฿45.50", { label: "กาแฟ", amount: 45.5, date: TODAY }],
    [
      "grab 120 เมื่อวาน",
      { label: "grab", amount: 120, date: addDays(TODAY, -1) },
    ],
    ["ค่าไฟ 1,250 บาท", { label: "ค่าไฟ", amount: 1250, date: TODAY }],
    [
      "BTS 47 yesterday",
      { label: "BTS", amount: 47, date: addDays(TODAY, -1) },
    ],
    ["ขนม 30 เมื่อวานซืน", { label: "ขนม", amount: 30, date: addDays(TODAY, -2) }],
  ])("reads %s", (text, expected) => {
    expect(parseQuickNote(text, TODAY)).toEqual(expected);
  });

  it.each([
    "ข้าว",
    "60",
    "7-11 45",
    "ข้าว 60 กาแฟ 45",
    "เดือนนี้ใช้ไปเท่าไหร่แล้ว? ตอบเป็นตัวเลข 1 ตัวนะ ขอบคุณมาก ๆ เลยนะ",
  ])("leaves %s to the AI", (text) => {
    expect(parseQuickNote(text, TODAY)).toBeNull();
  });

  it("works the same on repeated calls (no regex state)", () => {
    expect(parseQuickNote("grab 120 เมื่อวาน", TODAY)?.date).toBe(
      addDays(TODAY, -1),
    );
    expect(parseQuickNote("grab 120 เมื่อวาน", TODAY)?.date).toBe(
      addDays(TODAY, -1),
    );
  });
});

describe("rules", () => {
  const rules = [
    rule("ข้าว", "Food"),
    rule("GRAB", "Transport", "contains"),
    rule("grab food", "Food", "contains"),
  ];
  it("finds exact rules case-insensitively", () => {
    expect(findExactRule("Grab", rules)?.category).toBe("Transport");
    expect(findExactRule("ข้าวมันไก่", rules)).toBeUndefined();
  });
  it("prefers the longest contains-pattern", () => {
    expect(findMatchingRule("GRAB FOOD*1234 BANGKOK", rules)?.category).toBe(
      "Food",
    );
    expect(findMatchingRule("GRAB*RIDE 99", rules)?.category).toBe("Transport");
  });
});

describe("routing", () => {
  it.each([
    ["ข้าว 60", "haiku"],
    ["grab 120 กับ กาแฟ 45", "haiku"],
    // One number about past spending: code adds it up, Haiku only has to say it.
    ["เดือนนี้ใช้ไปเท่าไหร่", "haiku"],
    ["เดือนที่แล้วใช้เงินไปกับค่ากินเท่าไหร่คะ", "haiku"],
    ["How much did I spend on food?", "haiku"],
    // Other things that are simply in the sheet.
    ["เหลือเงินด้วยหรอเดือนที่แล่วอ่ะ", "haiku"],
    ["เดือนที่แล้วเหลือเงินไหม", "haiku"],
    ["Did I have money left last month?", "haiku"],
    ["เดือนนี้ค่าอาหารเท่าไหร่", "haiku"],
    ["เดือนที่แล้วรายรับเท่าไหร่", "haiku"],
    ["เงินเดือนเข้ายัง", "haiku"],
    ["จ่ายค่าเน็ตหรือยัง", "haiku"],
    ["จ่ายค่าไฟไปแล้วหรือเปล่า?", "haiku"],
    ["เมื่อวานใช้อะไรไปบ้าง", "haiku"],
    ["ซื้อกาแฟกี่ครั้งเดือนนี้", "haiku"],
    ["what did I buy yesterday?", "haiku"],
    ["งบอาหารเหลือเท่าไหร่", "haiku"],
    ["How much is left in my food budget?", "haiku"],
    ["ใครติดเงินอยู่บ้าง", "haiku"],
    ["Who owes me?", "haiku"],
    // Close to those, but it takes thinking, or the answer isn't in the sheet.
    ["เดือนนี้เหลือเงินเท่าไหร่", undefined],
    ["เงินเหลือพอถึงสิ้นเดือนไหม", undefined],
    ["งบเหลือใช้ได้วันละเท่าไหร่", undefined],
    ["ตั้งงบอาหารเท่าไหร่ดี", undefined],
    ["จ่ายค่าเน็ตยังไง", "sonnet"],
    ["เดือนนี้จ่ายบัตรหรือโอนพ่อก่อน จ่ายอะไรดี", undefined],
    ["ค่าตั๋วไปญี่ปุ่นเท่าไหร่", undefined],
    ["ราคาทองวันนี้เท่าไหร่", undefined],
    ["เดือนนี้ใช้เยอะกว่าเดือนที่แล้วไหม", undefined],
    ["ทำไมเดือนที่แล้วใช้เยอะ", "sonnet"],
    // Anything more than that number stays on Sonnet.
    ["เดือนนี้ใช้ไปเท่าไหร่แล้ว ควรลดตรงไหน", "sonnet"],
    ["เดือนนี้ใช้ไปเท่าไหร่ เทียบกับเดือนที่แล้ว", "sonnet"],
    ["ใช้ได้อีกวันละเท่าไหร่", undefined],
    ["เดือนหน้าจะใช้เท่าไหร่", undefined],
    ["How much should I spend on food?", "sonnet"],
    ["How much can I spend this week?", undefined],
    ["How much did I spend and why is it so high?", "sonnet"],
    ["How much more did I spend than last month?", undefined],
    ["ช่วยวางแผนเก็บเงินหน่อย", "sonnet"],
    // Asking to write a note down is a note, not a question.
    ["ช่วยจดข้าว 60", "haiku"],
    ["ช่วยบันทึกค่าไฟ 850 หน่อย", "haiku"],
    ["ช่วยลงทุน 5000 ดีไหม", undefined],
    ["ช่วยจดข้าว 60 แล้วสรุปเดือนนี้", undefined],
    // Thanks and OK, and nothing else.
    ["ขอบคุณครับ", "haiku"],
    ["ขอบคุณมากๆ ค่ะ 🙏", "haiku"],
    ["ok thanks!", "haiku"],
    ["โอเค", "haiku"],
    ["ขอบคุณ แล้วเดือนหน้าล่ะ", undefined],
    ["ok, plan my trip to Japan", "sonnet"],
    ["ครับผมอยากเก็บเงิน", undefined],
    ["ได้เลย", undefined], // "go ahead" with what was suggested
  ] as const)("%s → %s", (text, route) => {
    expect(clearRoute(text)).toBe(route);
  });
  it("short answers to the app's question stay on Haiku, also without '?'", () => {
    expect(clearRoute("ร้านกาแฟ", "Kopi Kaew คือร้านอะไรคะ?")).toBe("haiku");
    expect(clearRoute("เงินสด", "ปกติจ่ายด้วยบัญชีไหนคะ")).toBe("haiku");
    expect(
      clearRoute("ช่วยวางแผนเก็บเงินให้หน่อยได้ไหมว่าควรเริ่มยังไงดี", "บันทึกแล้ว"),
    ).toBe("sonnet");
  });
});

describe("totals and search", () => {
  const rows = [
    tx({ id: "a", amount: 60, category: "Food" }),
    tx({ id: "b", amount: 40, category: "Food", status: "void" }),
    tx({ id: "c", amount: 5000, category: "Transfer" }),
    tx({ id: "d", amount: 30000, type: "income", category: "Income" }),
    tx({ id: "e", amount: 47, category: "Transport", date: "2026-11-30" }),
  ];
  it("leaves out void rows and transfers", () => {
    const t = monthTotals(rows, "2026-12");
    expect(t.spent).toBe(60);
    expect(t.income).toBe(30000);
    expect(t.transfers).toBe(5000);
    expect(t.byCategory).toEqual([{ category: "Food", amount: 60, count: 1 }]);
  });
  it("searches newest first, skipping void unless asked", () => {
    expect(
      searchTransactions(rows, { category: "Food" }).map((r) => r.id),
    ).toEqual(["a"]);
    expect(
      searchTransactions(rows, { category: "Food", includeVoid: true })
        .map((r) => r.id)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(
      searchTransactions(rows, { to: "2026-11-30" }).map((r) => r.id),
    ).toEqual(["e"]);
  });
});

describe("session and tools", () => {
  const empty = (): Snapshot => emptySnapshot();
  const add = {
    date: TODAY,
    amount: 60,
    type: "expense",
    category: "Food",
    merchant: "",
    note: "ข้าว",
    account: "",
  };

  it("asks for an account when none is given and no default is set", () => {
    const s = new Session(empty());
    const r = runTool(s, "add_transaction", add, TODAY);
    expect(r.isError).toBe(true);
    expect(s.ops).toHaveLength(0);
  });

  it("uses the default account from memory", () => {
    const s = new Session(empty());
    s.saveMemory("default_account", "KBank");
    const r = runTool(s, "add_transaction", add, TODAY);
    expect(r.isError).toBe(false);
    expect(s.receipts[0]).toMatchObject({
      account: "KBank",
      amount: 60,
      action: "added",
    });
  });

  it("rejects bad input instead of saving it", () => {
    const s = new Session(empty());
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, account: "Cash", amount: -5 },
        TODAY,
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, account: "Cash", date: "2027-02-30" },
        TODAY,
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, account: "Cash", date: "2027-01-05" },
        TODAY,
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, account: "Cash", category: "Snacks" },
        TODAY,
      ).isError,
    ).toBe(true);
    expect(s.ops).toHaveLength(0);
  });

  it("voiding a row added in the same reply changes the queued add, never deletes", () => {
    const s = new Session(empty());
    const t = s.addTransaction({ ...add, type: "expense", account: "Cash" });
    s.updateTransaction(t.id, { status: "void" });
    expect(s.ops).toEqual([
      {
        kind: "add-transaction",
        tx: expect.objectContaining({ id: t.id, status: "void" }),
      },
    ]);
    expect(s.receipts[0].action).toBe("voided");
  });

  it("updating an existing row queues an update and keeps its sheet row", () => {
    const s = new Session({
      ...empty(),
      transactions: [tx({ id: "t_old", row: 7 })],
    });
    runTool(
      s,
      "update_transaction",
      {
        id: "t_old",
        date: null,
        amount: 80,
        type: null,
        category: null,
        merchant: null,
        note: null,
        account: null,
        status: null,
      },
      TODAY,
    );
    expect(s.ops.find((o) => o.kind === "update-transaction")).toMatchObject({
      tx: { id: "t_old", amount: 80, row: 7 },
    });
  });

  it("saving a rule twice updates it instead of adding a duplicate", () => {
    const s = new Session({
      ...empty(),
      rules: [{ ...rule("ข้าว", "Other"), row: 2 }],
    });
    runTool(
      s,
      "save_rule",
      {
        pattern: "ข้าว",
        match: "exact",
        category: "Food",
        merchant: "",
        type: "expense",
      },
      TODAY,
    );
    expect(s.data.rules).toHaveLength(1);
    expect(s.ops[0]).toMatchObject({
      kind: "update-rule",
      rule: { category: "Food", row: 2 },
    });
  });
});

describe("chat without AI", () => {
  const neverCalled = {} as Anthropic; // a rule match must not reach the model

  it("logs a note matching a saved rule, using the default account", async () => {
    const store = new MemoryStore({
      transactions: [],
      rules: [rule("ข้าว", "Food")],
      memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
    });
    const events: ChatEvent[] = [];
    await runChat({
      messages: [{ role: "user", content: "ข้าว 60" }],
      store,
      client: neverCalled,
      send: (e) => events.push(e),
      today: TODAY,
    });
    expect(events.map((e) => e.type)).toEqual([
      "text",
      "route",
      "work_list", // always sent, so a bar for a list that ended elsewhere goes away
      "saved",
      "done",
    ]);
    expect(store.data.transactions[0]).toMatchObject({
      amount: 60,
      category: "Food",
      account: "Cash",
      note: "ข้าว",
      status: "active",
    });
  });

  it("answers a statement file sent again from the sheet, without the AI reading it again", async () => {
    const fileHash = "a".repeat(64);
    const store = new MemoryStore({
      imports: [
        {
          account: "KBank",
          month: "2026-11",
          fileName: "nov.pdf",
          fileHash,
          rowsAdded: 42,
          rowsSkipped: 0,
          importedAt: "2026-12-01 10:00:00",
        },
      ],
    });
    const events: ChatEvent[] = [];
    await runChat({
      messages: [{ role: "user", content: "statement เดือนนี้" }],
      attachments: {
        statement: { fileName: "nov.pdf", fileHash, pageCount: 3, text: "..." },
      },
      store,
      client: neverCalled,
      send: (e) => events.push(e),
      today: TODAY,
    });
    expect(events[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("2026-12-01"),
    });
    expect(store.data.transactions).toHaveLength(0);
  });
});

describe("sheet checks", () => {
  it("treats a header that only lacks new end columns as repairable", () => {
    const old = TABS.Transactions.slice(0, -1);
    const found = new Map<string, string[] | undefined>([
      ["Transactions", [...old]],
    ]);
    expect(checkTabs(found)[0]).toEqual({
      tab: "Transactions",
      state: "missing-columns",
      from: old.length,
    });
  });
  it("reads Google Sheets day numbers", () => {
    expect(fromSheetSerial(46375)).toBe("2026-12-19");
  });
});

describe("tool definitions", () => {
  it("keep the strict tools few: the API rejects a too-large grammar (7 strict tools did)", async () => {
    // Adding a strict tool? Run npm run ai-check: the grammar limit is not published, only found by trying.
    const { TOOLS } = await import("@/lib/finance/tools");
    expect(TOOLS.filter((t) => t.strict).map((t) => t.name)).toEqual([
      "add_transaction",
      "update_transaction",
      "import_statement",
      "resolve_review",
      "read_month_totals",
      "save_rule",
    ]);
    expect(
      JSON.parse(JSON.stringify(TOOLS.find((t) => t.name === "save_account"))),
    ).not.toHaveProperty("strict");
  });

  it("stay within the API's limit of 16 nullable fields across strict tools", async () => {
    const { TOOLS } = await import("@/lib/finance/tools");
    const count = (schema: unknown): number => {
      if (!schema || typeof schema !== "object") return 0;
      const s = schema as Record<string, unknown>;
      const own = Array.isArray(s.anyOf) || Array.isArray(s.type) ? 1 : 0;
      return (
        own +
        Object.values(s).reduce<number>(
          (n, v) =>
            n +
            (Array.isArray(v)
              ? v.reduce<number>((m, x) => m + count(x), 0)
              : count(v)),
          0,
        )
      );
    };
    const total = TOOLS.filter((t) => t.strict).reduce(
      (n, t) => n + count(t.input_schema),
      0,
    );
    expect(total).toBeLessThanOrEqual(16);
  });
});
