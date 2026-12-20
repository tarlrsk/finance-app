// AI check: going through a set of transactions one by one, like a long Claude Projects chat.
import { describe, expect, it } from "vitest";
import type { Snapshot, Transaction } from "@/lib/finance/model";
import { WORK_LIST_KEY, workListOf } from "@/lib/finance/worklist";
import { TODAY, chat, saved, withDefault } from "./helpers";

const transfer = (n: number): Transaction =>
  saved({
    id: `t_${n}`,
    date: `2026-11-${String(n).padStart(2, "0")}`,
    amount: 100 + n,
    category: "Other",
    note: "",
    merchant: "",
    account: "KBank · Savings · 1111",
    source: "statement",
    description: `โอนให้ นาย สมหมาย ใจดี..`,
    row: n + 1,
  });
const transfers = Array.from({ length: 25 }, (_, i) => transfer(i + 1));
const base = (): Partial<Snapshot> => ({
  ...withDefault(),
  accounts: [
    {
      name: "KBank · Savings · 1111",
      type: "bank",
      last4: "1111",
      statementDay: 0,
      note: "",
    },
  ],
  transactions: transfers,
});
// The list as the app keeps it: 7 of 25 done, last touched today.
const midway = (): Partial<Snapshot> => ({
  ...base(),
  memory: [
    ...withDefault().memory!,
    {
      key: WORK_LIST_KEY,
      value: JSON.stringify({
        title: "โอนให้สมหมาย",
        ids: transfers.map((t) => t.id),
        done: transfers.slice(0, 7).map((t) => t.id),
      }),
      updatedAt: `${TODAY} 10:00:00`,
    },
  ],
});

describe("going through transactions one by one", () => {
  it("starts a list and shows only the first one", async () => {
    const { store, reply } = await chat(
      "อยากไล่ดูรายการโอนให้สมหมายทีละรายการ คุยทีละอัน",
      base(),
    );
    const list = workListOf(store.data, TODAY);
    expect(list?.ids).toHaveLength(25);
    expect(list?.ids[0]).toBe("t_1"); // oldest first
    expect(reply).toMatch(/25/);
    expect(reply).toMatch(/101/); // the first one
    expect(reply).not.toMatch(/113/); // not the whole list (a range like "฿101 to ฿125" is fine)
  });

  // The chat that started the list is long gone from the history: only the last question is there.
  it("long after the start, settles the item being discussed and goes on with the next", async () => {
    const { store, reply } = await chat(
      [
        { role: "user", content: "ok" },
        {
          role: "assistant",
          content: "รายการที่ 8: 8 พ.ย. โอนให้ นาย สมหมาย ใจดี ฿108 อันนี้ค่าอะไรคะ?",
        },
        { role: "user", content: "ค่าข้าว หารกัน" },
      ],
      midway(),
    );
    expect(store.data.transactions.find((t) => t.id === "t_8")?.category).toBe(
      "Food",
    );
    expect(workListOf(store.data, TODAY)?.done).toContain("t_8");
    expect(reply).toMatch(/109|9 พ\.ย\./); // the next one
  });

  it("answers a side question, keeps the list, and offers to go on", async () => {
    const { store, reply } = await chat(
      [
        { role: "user", content: "ok" },
        {
          role: "assistant",
          content: "รายการที่ 8: 8 พ.ย. โอนให้ นาย สมหมาย ใจดี ฿108 อันนี้ค่าอะไรคะ?",
        },
        { role: "user", content: "เดี๋ยวนะ เดือนพฤศจิกาโอนให้สมหมายไปรวมเท่าไหร่" },
      ],
      midway(),
    );
    expect(workListOf(store.data, TODAY)?.done).toHaveLength(7); // nothing marked done
    expect(reply).toMatch(/2,?825/); // 101 + … + 125
    expect(reply).toMatch(/ต่อ|รายการที่ 8|108/);
  });

  it("shows all of them when asked", async () => {
    const { reply } = await chat("ขอดูรายการโอนให้สมหมายทั้งหมดเลย", base());
    for (const n of [101, 113, 125]) expect(reply).toContain(String(n));
  });
});
