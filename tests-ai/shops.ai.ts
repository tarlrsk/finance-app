import { describe, expect, it } from "vitest";
import type { Rule } from "@/lib/finance/model";
import { chat, saved, withDefault } from "./helpers";

const rule = { pattern: "shopee", match: "contains", category: "Shopping", subcategory: "Online", merchant: "Shopee", type: "expense", createdAt: "", note: "", off: false } as Rule;
const history = [
  saved({ id: "t_1", date: "2026-11-02", amount: 300, category: "Shopping", merchant: "Shopee", note: "" }),
  saved({ id: "t_2", date: "2026-11-20", amount: 480, category: "Shopping", merchant: "Shopee", note: "" }),
];

describe("one shop, several categories", () => {
  it("after a correction that goes against a rule, asks: one-off or does the shop vary now", async () => {
    const { store, reply } = await chat("Shopee 480 วันที่ 20 พ.ย. จริงๆ เป็นอาหารแมวนะ ลงหมวด Food", { ...withDefault(), transactions: history, rules: [rule] });
    expect(store.data.transactions.find((t) => t.id === "t_2")?.category).toBe("Food");
    expect(reply).toMatch(/ครั้งเดียว|ทุกครั้ง|กฎ|rule|one-off/i);
    expect(store.data.rules[0].off).toBe(false); // not turned off without the user's answer
  });

  it("turns the rule off when the user says the shop varies", async () => {
    const { store } = await chat("Shopee ไม่ต้องจำหมวดแล้ว ซื้อหลายอย่าง", { ...withDefault(), transactions: history, rules: [rule] });
    expect(store.data.rules[0].off).toBe(true);
  });
});
