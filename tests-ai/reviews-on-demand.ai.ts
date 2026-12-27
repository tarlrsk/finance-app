// AI check: with only the number of To review items in the context, the AI looks them up when the message is
// about one of them, and doesn't when it isn't.
import { describe, expect, it } from "vitest";
import type { ReviewItem } from "@/lib/finance/model";
import { chat, withDefault } from "./helpers";

const SHOPS = ["Boots", "Lotus", "Big C", "HomePro", "B2S", "Watsons", "Uniqlo", "Amazon Cafe"];
const item = (id: string, description: string, amount: number): ReviewItem => ({
  id,
  date: "2026-12-03",
  description,
  amount,
  type: "expense",
  account: "Cash",
  question: "What was it for?",
  status: "open",
  createdAt: "",
  resolvedAt: "",
  ref: id,
  source: "statement",
});
const reviews = () => [
  ...SHOPS.map((s, i) => item(`r_${i + 1}`, `ชำระ ${s}`, 111 + i)),
  item("r_9", "โอนให้ นาย สมชาย ใจดี", 500),
];
const looked = (events: { type: string; step?: unknown }[]) =>
  JSON.stringify(events.filter((e) => e.type === "step")).includes("To review list");

describe("To review, looked up only when needed", () => {
  it.each([
    "ที่โอนให้สมชาย 500 คือค่าข้าวเย็นนะ", // Haiku
    "รายการที่โอนให้สมชายในรายการรอตรวจ คือค่าข้าวเย็น", // Sonnet
  ])("%s settles the item, without a double", async (text) => {
    const { store, tx, reply } = await chat(text, { ...withDefault(), reviews: reviews() });
    expect(store.data.reviews.find((r) => r.id === "r_9")?.status, reply).toBe("resolved");
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 500, category: "Food" });
  });

  it("a plain new note doesn't look them up", async () => {
    const { store, tx, events } = await chat("ข้าวมันไก่ 60", { ...withDefault(), reviews: reviews() });
    expect(tx).toHaveLength(1);
    expect(store.data.reviews.every((r) => r.status === "open")).toBe(true);
    expect(looked(events)).toBe(false);
  });
});
