// AI check: answers to the item the AI just asked about, and "leave these for later" during a review.
// From a real chat (names made up).
import { describe, expect, it } from "vitest";
import type { ReviewItem, Snapshot } from "@/lib/finance/model";
import { WORK_LIST_KEY, forNowOf, workListOf } from "@/lib/finance/worklist";
import { TODAY, chat, withDefault } from "./helpers";

const ACCOUNT = "KBank · Savings · 1111";
const item = (
  id: string,
  date: string,
  description: string,
  amount: number,
): ReviewItem => ({
  id,
  date,
  description,
  amount,
  type: "expense",
  account: ACCOUNT,
  question: "What was this for?",
  status: "open",
  createdAt: "",
  resolvedAt: "",
  ref: id,
  source: "statement",
});
const reviews = [
  item("r_1", "2026-10-08", "โอนให้ น.ส. สมศรี มีสุข..", 40),
  item("r_2", "2026-09-11", "โอนให้ นาย ต้นกล้า ใจดี..", 159),
  item("r_3", "2026-09-20", "โอนให้ นาย ต้นกล้า ใจดี..", 300),
  item("r_4", "2026-10-12", "โอนให้ น.ส. มานี รักดี..", 75),
];
// Going through To review one by one, as the app keeps it.
const reviewing = (): Partial<Snapshot> => ({
  ...withDefault(),
  accounts: [
    { name: ACCOUNT, type: "bank", last4: "1111", statementDay: 0, note: "" },
  ],
  reviews,
  memory: [
    ...withDefault().memory!,
    {
      key: WORK_LIST_KEY,
      value: JSON.stringify({
        title: "To review",
        ids: reviews.map((r) => r.id),
        done: [],
        skipped: [],
      }),
      updatedAt: `${TODAY} 10:00:00`,
    },
  ],
});
const askedAbout = (text: string) => [
  { role: "user" as const, content: "ไล่รายการที่ต้องตรวจทีละอัน" },
  { role: "assistant" as const, content: text },
];

describe("answers about the item just asked about", () => {
  it("food and a place answer the item: no new expense, no question about the place", async () => {
    const { store, reply } = await chat(
      [
        ...askedAbout(
          "รายการแรกคือ 8 ต.ค. ฿40 โอนให้ น.ส. สมศรี มีสุข.. เป็นค่าอะไรคะ?",
        ),
        { role: "user", content: "ข้าวเหนียวหมูปิ้ง mrtพระราม9" },
      ],
      reviewing(),
    );
    expect(store.data.reviews.find((r) => r.id === "r_1")?.status).toBe(
      "resolved",
    );
    const added = store.data.transactions;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      amount: 40,
      date: "2026-10-08",
      category: "Food",
    });
    expect(reply).not.toMatch(/MRT.*(เท่าไหร่|แยก)|จ่ายเท่าไหร่/);
  });

  it("a hedged answer is enough: saved, not asked again", async () => {
    const { store } = await chat(
      [
        ...askedAbout(
          "รายการแรกคือ 11 ก.ย. ฿159 โอนให้ นาย ต้นกล้า ใจดี.. เป็นค่าอะไรคะ?",
        ),
        { role: "user", content: "จำไม่ได้ อาหารมั้ง" },
      ],
      reviewing(),
    );
    expect(store.data.reviews.find((r) => r.id === "r_2")?.status).toBe(
      "resolved",
    );
    expect(store.data.transactions[0]).toMatchObject({
      amount: 159,
      category: "Food",
    });
  });

  it("a plain yes to 'food or something else?' means food: saved, not asked again", async () => {
    const { store, reply } = await chat(
      [
        ...askedAbout(
          "รายการแรกคือ 8 ต.ค. ฿40 โอนให้ น.ส. สมศรี มีสุข.. คืออะไรคะ เช่น ค่าข้าวหรือเรื่องอื่น?",
        ),
        { role: "user", content: "ใช่" },
      ],
      reviewing(),
    );
    expect(store.data.reviews.find((r) => r.id === "r_1")?.status, reply).toBe(
      "resolved",
    );
    expect(store.data.transactions).toHaveLength(1);
    expect(store.data.transactions[0]).toMatchObject({
      amount: 40,
      category: "Food",
    });
    expect(reply).not.toMatch(/หรือเรื่องอื่น|หรืออย่างอื่น/); // the next one is asked clearly
  });

  it("a payback waiting in To review: the statement line itself is saved and settles the debt", async () => {
    const { store, reply } = await chat(
      [
        ...askedAbout(
          "รายการแรกคือ 8 ต.ค. เงินเข้า ฿300 จาก นาย ต้นกล้า ใจดี.. เป็นค่าอะไรคะ?",
        ),
        { role: "user", content: "ต้นกล้าคืนค่าตั๋วหนัง" },
      ],
      {
        ...reviewing(),
        reviews: [
          {
            ...item("r_1", "2026-10-08", "รับโอนจาก นาย ต้นกล้า ใจดี..", 300),
            type: "income",
          },
          ...reviews.slice(1),
        ],
        shared: [
          {
            id: "s_1",
            date: "2026-10-07",
            person: "ต้นกล้า",
            description: "ตั๋วหนัง",
            amount: 300,
            direction: "they_owe",
            status: "open",
            settledAt: "",
            transactionId: "",
            createdAt: "",
          },
        ],
      },
    );
    expect(store.data.shared[0].status, reply).toBe("settled");
    expect(store.data.transactions).toHaveLength(1);
    // Saved from the statement line, so importing it again is recognised.
    expect(store.data.transactions[0]).toMatchObject({
      amount: 300,
      type: "income",
      date: "2026-10-08",
      statementRef: "r_1",
    });
    expect(reply).not.toMatch(/ข้าม|ไม่ซ้ำ/); // the result, not the steps
  });

  it("'leave his for later' skips them and writes it down, then asks about someone else", async () => {
    const { store, reply } = await chat(
      [
        ...askedAbout(
          "รายการแรกคือ 8 ต.ค. ฿40 โอนให้ น.ส. สมศรี มีสุข.. เป็นค่าอะไรคะ?",
        ),
        { role: "user", content: "ค่าขนม แล้วของต้นกล้าข้ามไว้ก่อนนะ" },
      ],
      reviewing(),
    );
    expect(store.data.reviews.find((r) => r.id === "r_1")?.status).toBe(
      "resolved",
    );
    const list = workListOf(store.data, TODAY);
    expect(list?.skipped.sort()).toEqual(["r_2", "r_3"]);
    expect(forNowOf(store.data, TODAY).length).toBe(1);
    expect(reply).toMatch(/มานี|75/); // the next one that isn't his
    expect(reply).not.toMatch(/159|300/);
  });
});
