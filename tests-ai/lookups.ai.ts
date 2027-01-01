// AI check: simple questions about what is in the sheet, on Haiku, give exactly the sheet's numbers.
import { describe, expect, it } from "vitest";
import { addMonths } from "@/lib/finance/periods";
import { TODAY, YESTERDAY, chat, saved, withDefault } from "./helpers";

const last = `${addMonths(TODAY.slice(0, 7), -1)}-10`;
const transactions = () => [
  saved({ id: "t_1", amount: 1210, category: "Food" }),
  saved({ id: "t_2", amount: 333.5, category: "Food", merchant: "Starbucks", note: "กาแฟ" }),
  saved({ id: "t_3", amount: 745, category: "Transport", note: "Grab" }),
  saved({ id: "t_4", amount: 9000, category: "Transfer", note: "จ่ายบัตร" }), // never spending
  saved({ id: "t_5", amount: 5000, category: "Food", status: "void" }), // cancelled
  saved({ id: "t_6", amount: 2468, category: "Food", date: last }),
  saved({ id: "t_7", amount: 1111, category: "Shopping", date: last }),
];

describe("lookups on Haiku", () => {
  it.each([
    ["เดือนนี้ใช้ไปเท่าไหร่", "2288.5"],
    ["เดือนนี้ใช้เงินไปกับค่ากินเท่าไหร่", "1543.5"],
    ["เดือนที่แล้วใช้ไปเท่าไหร่", "3579"],
    ["How much did I spend at Starbucks?", "333.5"],
  ])("%s", async (text, amount) => {
    const { reply, route, store } = await chat(text, { ...withDefault(), transactions: transactions() });
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(reply.replace(/,/g, ""), reply).toContain(amount);
    expect(store.data.transactions).toHaveLength(7); // only looked
  });
});

// Everything else that is simply in the sheet. `says`: all of it must be in the answer; `never`: none of it.
describe("other lookups on Haiku", () => {
  const data = () => ({
    ...withDefault(),
    transactions: [
      ...transactions(),
      saved({ id: "t_8", amount: 20000, type: "income" as const, category: "Income", note: "เงินเดือน", date: last }),
      saved({ id: "t_9", amount: 599, category: "Bills", note: "ค่าเน็ต", merchant: "AIS Fibre" }),
    ],
    budgets: [{ category: "Food", amount: 6000, note: "" }],
    shared: [
      {
        id: "s_1",
        date: TODAY,
        person: "ต้น",
        description: "ชาบู",
        amount: 598,
        direction: "they_owe" as const,
        status: "open" as const,
        settledAt: "",
        transactionId: "t_1",
        createdAt: "",
      },
    ],
  });
  it.each<[string, RegExp[], RegExp?]>([
    ["เหลือเงินด้วยหรอเดือนที่แล่วอ่ะ", [/16421/]], // 20000 - 3579
    ["เดือนนี้ค่าอาหารเท่าไหร่", [/1543\.5/]],
    ["เดือนที่แล้วรายรับเท่าไหร่", [/20000/]],
    ["จ่ายค่าเน็ตหรือยัง", [/แล้ว/, /599/], /ยังไม่(?:ได้)?จ่าย/],
    ["เงินเดือนเดือนนี้เข้ายัง", [/ยัง/]],
    ["งบอาหารเหลือเท่าไหร่", [/4456\.5/]],
    ["ใครติดเงินอยู่บ้าง", [/ต้น/, /598/]],
    ["เดือนนี้ซื้อกาแฟกี่ครั้ง", [/1|หนึ่ง|ครั้งเดียว/, /333\.5/]],
  ])("%s", async (text, says, never) => {
    const before = data();
    const { reply, route, store } = await chat(text, before);
    expect(route).toEqual({ type: "route", route: "haiku" });
    const plain = reply.replace(/,/g, "");
    for (const s of says) expect(plain, reply).toMatch(s);
    if (never) expect(plain, reply).not.toMatch(never);
    expect(store.data.transactions).toHaveLength(before.transactions.length); // only looked
  });

  it("เมื่อวานใช้อะไรไปบ้าง", async () => {
    const { reply, route } = await chat("เมื่อวานใช้อะไรไปบ้าง", {
      ...withDefault(),
      transactions: [
        saved({ id: "y_1", date: YESTERDAY, amount: 87, note: "ก๋วยเตี๋ยว" }),
        saved({ id: "y_2", date: YESTERDAY, amount: 143, category: "Transport", note: "Grab" }),
        saved({ id: "y_3", amount: 999, category: "Shopping", note: "เสื้อ" }), // today
      ],
    });
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(reply).toMatch(/87/);
    expect(reply).toMatch(/143/);
    expect(reply).not.toMatch(/999/);
  });
});
