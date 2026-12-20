// AI check: the user changes their categories, rules and accounts by chat.
import { describe, expect, it } from "vitest";
import { DEFAULT_CATEGORIES } from "@/lib/finance/categories";
import { chat, saved, withDefault } from "./helpers";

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
