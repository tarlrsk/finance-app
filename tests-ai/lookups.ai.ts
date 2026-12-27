// AI check: simple "how much did I spend" questions on Haiku give exactly the sheet's numbers.
import { describe, expect, it } from "vitest";
import { addMonths } from "@/lib/finance/periods";
import { TODAY, chat, saved, withDefault } from "./helpers";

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
