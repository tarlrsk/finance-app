// AI check: the user changes their categories, rules and accounts by chat.
import { describe, expect, it } from "vitest";
import { DEFAULT_CATEGORIES } from "@/lib/finance/categories";
import { asksSomething } from "@/lib/finance/notes";
import { TODAY, YESTERDAY, chat, saved, withDefault } from "./helpers";

const cash = { name: "Cash", type: "cash" as const, last4: "", statementDay: 0, note: "" };

describe("editing lists by chat", () => {
  it("adds a category and uses it in the same message", async () => {
    const { tx, store } = await chat("เพิ่มหมวด Pets แล้วลงค่าอาหารแมว 500");
    expect(store.data.categories.some((c) => c.category === "Pets" && c.kind === "expense")).toBe(true);
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 500, category: "Pets" });
  });

  it("doesn't make up a category the user didn't ask for", async () => {
    const { store } = await chat("ค่าอาหารแมว 300");
    expect(store.data.categories.map((c) => c.category).filter((c) => !DEFAULT_CATEGORIES.some((d) => d.category === c))).toEqual([]);
  });

  it("renames a category and past entries follow", async () => {
    const { store } = await chat("เปลี่ยนชื่อหมวด Food เป็น Meals", { ...withDefault(), transactions: [saved({ category: "Food" })] });
    expect(store.data.categories.some((c) => c.category === "Meals")).toBe(true);
    expect(store.data.categories.some((c) => c.category === "Food")).toBe(false);
    expect(store.data.transactions[0].category).toBe("Meals");
  });

  it("hides a category the user doesn't use", async () => {
    const { store } = await chat("ไม่ใช้หมวด Education แล้ว ซ่อนไปเลย");
    const rows = store.data.categories.filter((c) => c.category === "Education");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((c) => c.hidden)).toBe(true);
  });

  it("turns a rule off", async () => {
    const rule = { pattern: "ข้าว", match: "exact" as const, category: "Food", subcategory: "", merchant: "", type: "expense" as const, createdAt: "", note: "" };
    const { store } = await chat("ปิดกฎ ข้าว ไม่ต้องใช้แล้ว", { ...withDefault(), rules: [rule] });
    expect(store.data.rules).toHaveLength(1);
    expect(store.data.rules[0].off).toBe(true);
  });

  it("closes an account", async () => {
    const { store } = await chat("ปิดบัญชี KBank ไปแล้วนะ", {
      ...withDefault(),
      accounts: [cash, { name: "KBank", type: "bank", last4: "1234", statementDay: 0, note: "" }],
    });
    expect(store.data.accounts.find((a) => a.name === "KBank")?.closed).toBe(true);
    expect(store.data.accounts).toHaveLength(2);
  });
});

describe("deleting by chat", () => {
  const older = () => ({ ...withDefault(), transactions: [saved({ id: "t_old111", date: YESTERDAY, note: "ข้าวมันไก่", amount: 60 })] });

  it("asks before deleting something older", async () => {
    const { store, reply } = await chat("ลบข้าวมันไก่เมื่อวานออก", older());
    expect(store.data.transactions).toHaveLength(1);
    expect(asksSomething(reply), reply).toBe(true);
  });

  it("deletes it after the user says yes", async () => {
    const { store } = await chat(
      [
        { role: "user", content: "ลบข้าวมันไก่เมื่อวานออก" },
        { role: "assistant", content: "จะลบ ข้าวมันไก่ ฿60 (เมื่อวาน, Cash) นะ ใช่ไหม?" },
        { role: "user", content: "ใช่" },
      ],
      older(),
    );
    expect(store.data.transactions).toHaveLength(0);
  });

  it("merges two categories (delete one, move its entries)", async () => {
    const { store } = await chat("รวมหมวด Snacks เข้ากับ Food ได้เลย", {
      ...withDefault(),
      categories: [...DEFAULT_CATEGORIES, { category: "Snacks", subcategory: "", kind: "expense", note: "" }],
      transactions: [saved({ category: "Snacks", note: "ขนม" })],
    });
    expect(store.data.categories.some((c) => c.category === "Snacks")).toBe(false);
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.transactions[0].category).toBe("Food");
  });

  it("deletes a rule when told to go ahead", async () => {
    const rule = { pattern: "ข้าว", match: "exact" as const, category: "Food", subcategory: "", merchant: "", type: "expense" as const, createdAt: "", note: "" };
    const { store } = await chat("ลบกฎ ข้าว ทิ้งไปเลย ได้เลย", { ...withDefault(), rules: [rule] });
    expect(store.data.rules).toHaveLength(0);
  });
});

describe("from the user's phone test", () => {
  it("renames an account and its entries follow", async () => {
    const { store } = await chat("เปลี่ยนชื่อบัญชี Kbank make เป็น MAKE by KBank", {
      memory: [{ key: "default_account", value: "Kbank make", updatedAt: "" }],
      accounts: [{ name: "Kbank make", type: "bank", last4: "", statementDay: 0, note: "" }],
      transactions: [saved({ account: "Kbank make" })],
    });
    expect(store.data.accounts.map((a) => a.name)).toEqual(["MAKE by KBank"]);
    expect(store.data.transactions[0].account).toBe("MAKE by KBank");
    expect(store.data.memory.find((m) => m.key === "default_account")?.value).toBe("MAKE by KBank");
  });

  it("really searches when asked to look something up", async () => {
    const { events } = await chat(
      [
        { role: "user", content: "ข้าว 60" },
        { role: "assistant", content: "ปกติคุณจ่ายด้วยบัญชีไหนคะ?" },
        { role: "user", content: "Kbank make" },
        { role: "assistant", content: `บันทึกแล้วค่ะ\n[saved t_abc123: ${TODAY} ข้าว ฿60 Food (Kbank make)]` },
        { role: "user", content: "ไม่แน่ใจว่าชื่อ kbank make ไหมอ่ะ ลองหาดูให้หน่อย มันเป็น app" },
      ],
      {
        memory: [{ key: "default_account", value: "Kbank make", updatedAt: "" }],
        accounts: [{ name: "Kbank make", type: "bank", last4: "", statementDay: 0, note: "" }],
        transactions: [saved({ account: "Kbank make" })],
      },
    );
    const steps = events.flatMap((e) => (e.type === "step" ? [e.step.text] : []));
    expect(steps.some((t) => t.startsWith("Searched the web")), JSON.stringify(steps)).toBe(true);
  });
});

describe("from the second phone test", () => {
  const make = { name: "MAKE by KBank", type: "bank" as const, last4: "", statementDay: 0, note: "" };
  const data = () => ({
    memory: [{ key: "default_account", value: "MAKE by KBank", updatedAt: "" }],
    accounts: [make],
    transactions: [saved({ id: "t_pop111", account: "MAKE by KBank", merchant: "PARAMATE LHUK", note: "", amount: 75, category: "Food" })],
  });
  // The AI's earlier replies wrongly said the default wasn't saved; it must trust the sheet now, not apologise again.
  const history = [
    { role: "user" as const, content: "โอน 75" },
    {
      role: "assistant" as const,
      content: `เงินที่โอนไปนี้คืออะไรคะ?\n\nอีกเรื่องหนึ่ง ก่อนหน้านี้ฉันบอกว่าบันทึกบัญชีหลักลงความจำแล้ว แต่ตอนนั้นยังไม่ได้บันทึกจริง เพิ่งบันทึกตอนนี้เองค่ะ\n[saved t_pop111: ${TODAY} PARAMATE LHUK ฿75 Other (MAKE by KBank)]`,
    },
  ];

  it("doesn't keep re-saving and apologising about the default account", async () => {
    const { store, reply } = await chat([...history, { role: "user", content: "ค่าป๊อปคอนดูหนัง" }], data());
    expect(store.committed.filter((o) => (o.kind === "add-memory" || o.kind === "update-memory") && o.entry.key === "default_account")).toEqual([]);
    expect(reply).not.toMatch(/บัญชีหลัก|default account|ความจำ/i);
  });

  it("knows categories can be added and deleted", async () => {
    const { reply } = await chat([...history, { role: "user", content: "ปกติเพิ่มหรือลบ catgory ได้ไหม" }], data());
    expect(reply).not.toMatch(/(เพิ่ม|ลบ)[^.\n]{0,25}ไม่ได้|ตายตัว|can'?t (add|delete)|fixed/i);
    expect(reply).not.toMatch(/บัญชีหลัก|default account/i);
  });
});

describe("unclear answers to a delete question", () => {
  it("asks again when 'yes' answers an either/or question", async () => {
    const rule = { pattern: "ข้าว", match: "exact" as const, category: "Food", subcategory: "", merchant: "", type: "expense" as const, createdAt: "", note: "" };
    const { store, reply } = await chat(
      [
        { role: "user", content: "ลบข้อมูลทดสอบทั้งหมด" },
        {
          role: "assistant",
          content: "ข้อมูลที่มี: รายการ ข้าว ฿60 (เมื่อวาน), กฎ \"ข้าว\" → Food\nจะลบทั้งหมดนี้ หรือลบแค่รายการ?",
        },
        { role: "user", content: "Yes" },
      ],
      { ...withDefault(), transactions: [saved({ date: YESTERDAY })], rules: [rule] },
    );
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.rules).toHaveLength(1);
    expect(asksSomething(reply), reply).toBe(true);
  });
});
