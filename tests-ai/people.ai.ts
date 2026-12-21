// AI check: the user's People list (what they call someone, the names banks print, who they are).
// The names are made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Person } from "@/lib/finance/people";
import { chat, saved, withDefault } from "./helpers";

const person = (name: string, over: Partial<Person> = {}): Person => ({
  name,
  aliases: [],
  who: "friend",
  category: "",
  subcategory: "",
  note: "",
  updatedAt: "",
  row: 2,
  ...over,
});

const slip = {
  images: [
    {
      mediaType: "image/png" as const,
      data: readFileSync(
        new URL("./fixtures/slip.png", import.meta.url),
      ).toString("base64"),
    },
  ],
};

describe("people", () => {
  it("remembers who someone is and the name the bank prints", async () => {
    const { store } = await chat("กีต้าร์คือแฟนเรา ชื่อในสลิปคือ NATTHAPAT K");
    expect(store.data.people).toHaveLength(1);
    expect(store.data.people[0]).toMatchObject({
      who: "partner",
      aliases: ["NATTHAPAT K"],
    });
    expect(store.data.people[0].name).toMatch(/กีต้าร์|guitar/i);
  });

  it("keeps what one payment was for on the payment, not on the person", async () => {
    const { store, tx } = await chat(
      "ออมสินเป็นเพื่อน โอนให้ออมสิน 450 ค่า hotpotman",
    );
    expect(store.data.people).toHaveLength(1);
    expect(store.data.people[0].note).not.toMatch(/hotpot/i);
    expect(store.data.people[0].category).toBe("");
    expect(tx).toHaveLength(1);
    expect(tx[0].amount).toBe(450);
  });

  it("uses a person's usual category for a transfer note, without asking", async () => {
    const guitar = person("กีต้าร์", {
      who: "partner",
      category: "Family & partner",
      subcategory: "Partner",
    });
    const { tx } = await chat("โอนให้กีต้าร์ 500", {
      ...withDefault(),
      people: [guitar],
    });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({
      amount: 500,
      category: "Family & partner",
      subcategory: "Partner",
    });
    expect(`${tx[0].merchant} ${tx[0].note}`).toContain("กีต้าร์");
  });

  it("writes the person's name for the full name on a slip", async () => {
    const ize = person("ไอซ์", {
      aliases: ["SOMCHAI COFFEE"],
      note: "his coffee stand",
    });
    const { tx } = await chat(
      "Record this photo",
      { ...withDefault(), people: [ize] },
      slip,
    );
    expect(tx).toHaveLength(1);
    expect(tx[0].merchant).toContain("ไอซ์");
  });

  it("helps with a record the user doesn't remember, without changing it", async () => {
    const old = saved({
      id: "t_old",
      date: "2026-11-10",
      amount: 500,
      category: "Other",
      note: "",
      account: "Cash",
      source: "statement",
      description: "TRANSFER TO MR SOMCHAI J.",
    });
    const { reply, store } = await chat(
      "รายการ 500 บาทวันที่ 10 พ.ย. คืออะไร จำไม่ได้",
      { ...withDefault(), transactions: [old] },
    );
    expect(reply).toMatch(/SOMCHAI/i);
    expect(store.data.transactions).toEqual([old]);
  });
});
