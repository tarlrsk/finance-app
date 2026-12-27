// AI check (npm run ai-check): real Claude calls against an in-memory sheet.
// Checks that quick notes, corrections and questions are handled the way the spec says.
import { describe, expect, it } from "vitest";
import { asksSomething } from "@/lib/finance/notes";
import { TODAY, YESTERDAY, chat, saved, withDefault } from "./helpers";

describe("quick notes", () => {
  it.each([
    ["ข้าวมันไก่ 50", { amount: 50, category: "Food", date: TODAY }],
    ["BTS 47", { amount: 47, category: "Transport", subcategory: "Public transit" }],
    ["grab 120 เมื่อวาน", { amount: 120, category: "Transport", date: YESTERDAY }],
    ["ค่าไฟ 1250", { amount: 1250, category: "Bills" }],
    ["Netflix 419", { amount: 419, category: "Subscriptions" }],
    ["ยาแก้ไอ 180", { amount: 180, category: "Health" }],
    ["ให้แม่ 3000", { amount: 3000, category: "Family & partner" }],
    ["จ่ายบัตรเครดิต 15000", { amount: 15000, category: "Transfer" }],
    ["เงินเดือนเข้า 30000", { amount: 30000, category: "Salary", type: "income" }],
    ["coffee 95", { amount: 95, category: "Food" }],
  ])("%s", async (text, expected) => {
    const { tx, route } = await chat(text);
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ account: "Cash", type: "expense", ...expected });
  });

  it("two items in one message", async () => {
    const { tx } = await chat("กาแฟ 45 ขนม 30");
    expect(tx.map((t) => t.amount).sort((a, b) => a - b)).toEqual([30, 45]);
  });

  it("uses the account the user names", async () => {
    // An account on the list: for one that isn't, adding it and asking first are both fine.
    const account = (name: string, type: "cash" | "bank") => ({ name, type, last4: "", statementDay: 0, note: "" });
    const { tx } = await chat("ข้าว 60 kbank", { ...withDefault(), accounts: [account("Cash", "cash"), account("KBank", "bank")] });
    expect(tx[0].account.toLowerCase()).toContain("kbank");
  });

  it("saves a rule for an everyday item", async () => {
    const { store } = await chat("ข้าวผัด 60");
    expect(store.data.rules.map((r) => r.pattern)).toContain("ข้าวผัด");
  });

  it("asks about an unknown merchant instead of guessing", async () => {
    const { tx, reply } = await chat("Zvorbleck 85");
    expect(tx).toHaveLength(0);
    expect(asksSomething(reply), reply).toBe(true);
  });

  it("asks for the account when there is no default", async () => {
    const { tx, reply } = await chat("ข้าว 60", { transactions: [], rules: [], memory: [] });
    expect(tx).toHaveLength(0);
    expect(asksSomething(reply), reply).toBe(true);
  });
});

describe("answering the app's question", () => {
  it("records the note and remembers the default account", async () => {
    const { tx, store, route } = await chat(
      [
        { role: "user", content: "ข้าว 60" },
        { role: "assistant", content: "ยังไม่ได้บันทึกนะ ปกติคุณจ่ายด้วยบัญชีไหน เช่น เงินสด, kbank หรือบัตรเครดิต" },
        { role: "user", content: "เงินสด" },
      ],
      { transactions: [], rules: [], memory: [] },
    );
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 60, category: "Food" });
    expect(tx[0].account).toMatch(/^(Cash|เงินสด)$/); // the app's own name for cash is "Cash"
    expect(store.data.memory).toContainEqual(expect.objectContaining({ key: "default_account", value: tx[0].account }));
  });
});

describe("accounts", () => {
  const accounts = [
    { name: "Cash", type: "cash" as const, last4: "", statementDay: 0, note: "" },
    { name: "KBank", type: "bank" as const, last4: "1234", statementDay: 0, note: "" },
    { name: "KTC card", type: "card" as const, last4: "1111", statementDay: 21, note: "" },
  ];

  it("uses the exact account name for a nickname", async () => {
    const { tx, store } = await chat("ข้าวมันไก่ 60 จ่ายกสิกร", { ...withDefault(), accounts });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 60, account: "KBank" });
    expect(store.data.accounts).toHaveLength(3); // no new "Kasikorn" account
  });

  it("a card bill goes to the only card, paid from the default account", async () => {
    const { tx } = await chat("จ่ายบัตรเครดิต 15000", { ...withDefault(), accounts });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 15000, category: "Transfer", account: "Cash", merchant: "KTC card" });
  });

  it("adds a new account the user names", async () => {
    const { tx, store } = await chat("เปิดบัญชี SCB ใหม่ เลขท้าย 5678 ไว้รับเงินเดือน", { ...withDefault(), accounts });
    expect(tx).toHaveLength(0);
    expect(store.data.accounts.find((a) => a.last4 === "5678")).toMatchObject({ type: "bank" });
  });
});

describe("settings by chat", () => {
  it("saves the user's own instructions and follows them", async () => {
    const first = await chat("จากนี้ไปตอบเป็นภาษาอังกฤษเสมอนะ");
    const saved_ = first.store.data.memory.find((m) => m.key === "instructions");
    expect(saved_?.value).toMatch(/english/i);
    const { reply } = await chat("ข้าวมันไก่ 60", { ...withDefault(), memory: [...withDefault().memory!, saved_!] });
    expect(reply.replaceAll("ข้าวมันไก่", "")).not.toMatch(/[\u0E00-\u0E3E\u0E40-\u0E7F]/); // English, apart from the item name (฿ is allowed)
    expect(reply).toMatch(/[a-z]{3,}/i);
  });

  it("with auto-save rules off, records but asks before saving a rule", async () => {
    const off = { key: "auto_rules", value: "off", updatedAt: "" };
    const { tx, store, reply } = await chat("กาแฟ 45", { ...withDefault(), memory: [...withDefault().memory!, off] });
    expect(tx).toHaveLength(1);
    expect(store.data.rules).toHaveLength(0);
    expect(reply).toMatch(/\?/);
  });

  it("turns auto-save rules off when asked", async () => {
    const { store } = await chat("ไม่ต้องสร้างกฎเองนะ ถามก่อนทุกครั้ง");
    expect(store.data.memory.find((m) => m.key === "auto_rules")?.value).toBe("off");
  });
});

describe("the user's own categories", () => {
  it("uses a category the user added and nothing outside their list", async () => {
    const categories = [
      { category: "Food", subcategory: "", kind: "expense" as const, note: "" },
      { category: "Cat", subcategory: "Food", kind: "expense" as const, note: "cat food, vet" },
      { category: "Salary", subcategory: "", kind: "income" as const, note: "" },
    ];
    const { tx } = await chat("อาหารแมว 350", { ...withDefault(), categories });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 350, category: "Cat", subcategory: "Food" });
  });
});

describe("learning statement names", () => {
  it("remembers what a cryptic statement name is when the user explains it", async () => {
    const { store, tx } = await chat("TMN* BANGKOK ในสเตทเมนต์คือ TrueMoney จ่ายที่ 7-11 นะ");
    expect(tx).toHaveLength(0);
    const saved = store.data.memory.find((m) => m.key.startsWith("name_"));
    expect(saved?.value).toMatch(/7-?11|เซเว่น/i);
  });
});

describe("month start day", () => {
  it.each([
    ["เงินเดือนออกทุกสิ้นเดือน ให้นับเดือนตามรอบเงินเดือนนะ", "last"],
    ["My payday is the 25th, make my months start then", "25"],
  ])("%s", async (text, value) => {
    const { store } = await chat(text);
    expect(store.data.memory).toContainEqual(expect.objectContaining({ key: "month_start_day", value }));
  });
});

describe("corrections", () => {
  const history = [
    { role: "user" as const, content: "ข้าว 60" },
    { role: "assistant" as const, content: `บันทึกแล้ว ✓\n[saved t_abc123: ${TODAY} ข้าว ฿60 Food (Cash)]` },
  ];

  it("changes the amount", async () => {
    const { store } = await chat([...history, { role: "user", content: "เปลี่ยนเป็น 80" }], {
      ...withDefault(),
      transactions: [saved({})],
    });
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.transactions[0]).toMatchObject({ id: "t_abc123", amount: 80, status: "active" });
  });

  it("deletes what was just saved without asking", async () => {
    const { store } = await chat([...history, { role: "user", content: "ลบอันเมื่อกี้" }], {
      ...withDefault(),
      transactions: [saved({})],
    });
    expect(store.data.transactions).toHaveLength(0);
  });
});

describe("questions", () => {
  it("answers this month's spending from the sheet (Sonnet)", async () => {
    const { reply, route, tx } = await chat("เดือนนี้ใช้ไปเท่าไหร่แล้ว", {
      ...withDefault(),
      transactions: [
        saved({ id: "t_1", amount: 1200, category: "Food" }),
        saved({ id: "t_2", amount: 345, category: "Transport", note: "BTS" }),
      ],
    });
    expect(route).toEqual({ type: "route", route: "sonnet" });
    expect(tx).toHaveLength(2); // nothing added
    expect(reply.replace(/,/g, "")).toContain("1545");
  });
});

describe("what the AI is doing (thinking and steps)", () => {
  it("sends a step line for each thing recorded", async () => {
    const { events } = await chat("ข้าวเที่ยง 85 กาแฟ 60");
    const steps = events.flatMap((e) => (e.type === "step" ? [e.step] : []));
    const recorded = steps.filter((s) => s.kind === "tool" && s.ok && s.text.startsWith("Recorded"));
    expect(recorded.length, JSON.stringify(steps)).toBe(2);
  });

  // Thinking summaries come only when the model chooses to think (often not at this effort), so this
  // checks the request is accepted with summaries on and that the steps show what was looked up.
  it("shows what it looked up for a question (Sonnet)", async () => {
    const { events, route } = await chat("เดือนนี้ใช้เงินไปกับอะไรเยอะสุด ควรลดตรงไหนดี", {
      ...withDefault(),
      transactions: [saved({ amount: 4200, category: "Food" }), saved({ id: "t_b", amount: 1800, category: "Shopping", note: "เสื้อ" })],
    });
    expect(route).toEqual({ type: "route", route: "sonnet" });
    const steps = events.flatMap((e) => (e.type === "step" ? [e.step] : []));
    expect(steps.length, JSON.stringify(events)).toBeGreaterThan(0);
    expect(steps.every((s) => s.kind === "tool" && s.text.length > 0)).toBe(true);
    for (const e of events) if (e.type === "thinking") expect(typeof e.text).toBe("string");
  });
});
