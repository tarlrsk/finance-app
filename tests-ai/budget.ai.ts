import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/chat-protocol";
import { addMonths } from "@/lib/finance/periods";
import { TODAY, chat, saved, withDefault } from "./helpers";

const thisMonth = TODAY.slice(0, 7);
const lastMonth = addMonths(thisMonth, -1);
const day = (month: string, d: string) => `${month}-${d}`;
const cards = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "card" ? [e.card.kind] : []));

// Spending: this month Food is over its budget, Transport is fine; last month for comparison.
const history = [
  saved({ id: "t_1", date: day(thisMonth, "01"), amount: 4200, category: "Food", note: "ข้าว" }),
  saved({ id: "t_2", date: day(thisMonth, "01"), amount: 2500, category: "Food", note: "grab food" }),
  saved({ id: "t_3", date: day(thisMonth, "01"), amount: 600, category: "Transport", note: "BTS" }),
  saved({ id: "t_4", date: day(lastMonth, "10"), amount: 3000, category: "Food", note: "ข้าว" }),
  saved({ id: "t_5", date: day(lastMonth, "11"), amount: 900, category: "Transport", note: "BTS" }),
];
const budgets = [
  { category: "Food", amount: 6000, note: "" },
  { category: "Transport", amount: 2000, note: "" },
];

describe("budgets and charts", () => {
  it("sets a budget from chat and shows the budget card", async () => {
    const { store, events } = await chat("ตั้งงบค่ากินเดือนละ 6000", { ...withDefault(), transactions: history });
    expect(store.data.budgets).toMatchObject([{ category: "Food", amount: 6000 }]);
    expect(cards(events)).toContain("budget");
  });

  it("answers 'how am I doing' with the budget card and points out what is over", async () => {
    const { events, reply } = await chat("งบเดือนนี้เป็นยังไงบ้าง", { ...withDefault(), transactions: history, budgets });
    expect(cards(events)).toContain("budget");
    expect(reply).toMatch(/food|อาหาร|ค่ากิน|กิน/i);
  });

  it("shows a breakdown by category", async () => {
    const { events } = await chat("เดือนนี้ใช้เงินไปกับอะไรบ้าง ขอดูเป็นกราฟ", { ...withDefault(), transactions: history });
    expect(cards(events)).toContain("categories");
  });

  it("compares with last month", async () => {
    const { events } = await chat("ค่ากินเดือนนี้เทียบกับเดือนที่แล้วเป็นยังไง", { ...withDefault(), transactions: history });
    expect(cards(events).some((k) => k === "compare" || k === "trend")).toBe(true);
  });
});
