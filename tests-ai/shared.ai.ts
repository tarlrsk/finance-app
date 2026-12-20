import { describe, expect, it } from "vitest";
import { TODAY, chat, saved, withDefault } from "./helpers";

const dinner = saved({ id: "t_dinner", amount: 1196, category: "Food", note: "ชาบู", merchant: "Shabu" });
const owed = {
  id: "s_aom1",
  date: TODAY,
  person: "ออม",
  description: "ชาบู",
  amount: 598,
  direction: "they_owe" as const,
  status: "open" as const,
  settledAt: "",
  transactionId: "t_dinner",
  createdAt: "",
};

describe("paybacks and shared money", () => {
  it("a friend paying back lowers spending instead of counting as income", async () => {
    const { tx } = await chat("เพื่อนโอนคืนค่าข้าว 300");
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount: 300, type: "income", category: "Food" });
  });

  it("records a shared dinner and who owes what", async () => {
    const { tx, store } = await chat("ไปกินชาบูกับออม จ่ายไปทั้งหมด 1196 ออมติดเงินครึ่งนึง");
    const purchase = tx.find((t) => t.amount === 1196);
    expect(purchase).toMatchObject({ type: "expense", category: "Food" });
    expect(store.data.shared).toHaveLength(1);
    expect(store.data.shared[0]).toMatchObject({ amount: 598, direction: "they_owe", status: "open", transactionId: purchase?.id });
  });

  it("settles up when the friend pays back", async () => {
    const { tx, store } = await chat("ออมโอนคืนค่าชาบูแล้ว", { ...withDefault(), transactions: [dinner], shared: [owed] });
    expect(store.data.shared[0]).toMatchObject({ status: "settled" });
    expect(tx.find((t) => t.type === "income")).toMatchObject({ amount: 598, category: "Food" });
  });

  it("answers who owes the user", async () => {
    const { reply } = await chat("ใครติดเงินเราอยู่บ้าง", { ...withDefault(), transactions: [dinner], shared: [owed] });
    expect(reply).toMatch(/ออม/);
    expect(reply).toMatch(/598/);
  });

  it("doesn't start tracking on its own", async () => {
    const { store } = await chat("กินข้าวกับเพื่อน 450");
    expect(store.data.shared).toHaveLength(0);
  });
});
