import { describe, expect, it } from "vitest";
import type { ReviewItem } from "@/lib/finance/model";
import { chat, withDefault } from "./helpers";

const item = (
  id: string,
  date: string,
  description: string,
  amount: number,
  question: string,
): ReviewItem => ({
  id,
  date,
  description,
  amount,
  type: "expense",
  account: "KBank",
  question,
  status: "open",
  createdAt: "",
  resolvedAt: "",
  ref: id,
  source: "statement",
});
const reviews = [
  item(
    "r_1",
    "2026-09-03",
    "ชำระ Boots ฟอร์จูนทาวน์",
    25,
    "Is this Boots? Health > Pharmacy?",
  ),
  item(
    "r_2",
    "2026-09-03",
    "โอนให้ น.ส. ชนินิกานต์ นุชนา..",
    67,
    "Who is this and what for?",
  ),
];

describe("To review, one at a time", () => {
  // The context lists both as open for the whole reply; after settling Boots the AI must move on to the
  // transfer, not start asking about Boots again.
  it("after settling one item, asks about the next one, not the one just settled", async () => {
    const { store, reply } = await chat(
      [
        { role: "user", content: "ไล่รายการที่ต้องตรวจทีละข้อ" },
        {
          role: "assistant",
          content:
            "ข้อแรกคือ 3 ก.ย. ชำระ Boots ฟอร์จูนทาวน์ ฿25 ลงเป็น Health > Pharmacy ได้ไหมคะ?",
        },
        { role: "user", content: "ใช่ ยาดม" },
      ],
      { ...withDefault(), reviews },
    );
    expect(store.data.reviews.find((r) => r.id === "r_1")?.status).toBe(
      "resolved",
    );
    expect(store.data.reviews.find((r) => r.id === "r_2")?.status).toBe("open");
    expect(reply).toMatch(/ชนินิกานต์|67/);
    expect(reply).not.toMatch(/ไม่ใช่.*ข้อต่อไป|Boots.*ใช่ร้าน/);
  });
});
