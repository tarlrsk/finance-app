// AI check: guesses from the user's habits, misspelled names, and the note about the user.
import { describe, expect, it } from "vitest";
import { asksSomething } from "@/lib/finance/notes";
import type { Person } from "@/lib/finance/people";
import { TODAY, chat, saved, withDefault } from "./helpers";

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

// ฿179 around the 5th for four months, then one the user doesn't remember.
const monthsBack = (m: number) => {
  const d = new Date(`${TODAY.slice(0, 7)}-05T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - m);
  return d.toISOString().slice(0, 10);
};
const youtube = [4, 3, 2, 1].map((m, i) =>
  saved({ id: `t_yt${i}`, date: monthsBack(m), amount: 179, merchant: "YouTube Premium", note: "", category: "Entertainment", source: "statement", description: "GOOGLE*YOUTUBE", row: i + 2 }),
);

describe("habits and guesses", () => {
  it("gives a reasoned guess for a record nobody remembers, without changing it", async () => {
    const odd = saved({ id: "t_odd", date: monthsBack(0) <= TODAY ? monthsBack(0) : monthsBack(1), amount: 179, category: "Other", note: "", merchant: "", source: "statement", description: "GOOGLE*YT 8812", row: 10 });
    const { reply, store } = await chat("รายการ 179 บาท GOOGLE*YT อันนี้คืออะไร จำไม่ได้", { ...withDefault(), transactions: [...youtube, odd] });
    expect(reply).toMatch(/youtube/i);
    expect(store.data.transactions.find((t) => t.id === "t_odd")?.category).toBe("Other"); // not changed before the user agrees
  });

  it("fixes a clear typo of a person's name", async () => {
    const guitar = person("กีต้าร์", { who: "partner", category: "Family & partner", subcategory: "Partner" });
    const { tx, reply } = await chat("โอนให้กีตา 300", { ...withDefault(), people: [guitar] });
    expect(tx).toHaveLength(1);
    expect(`${tx[0].merchant} ${tx[0].note}`).toContain("กีต้าร์");
    expect(reply).toContain("กีต้าร์");
  });

  it("asks when a misspelled name could be two people", async () => {
    const { tx, reply } = await chat("โอนให้ Ike 200", { ...withDefault(), people: [person("Ice"), person("Ize")] });
    expect(tx).toHaveLength(0);
    expect(asksSomething(reply), reply).toBe(true);
  });

  it("keeps a short note about the user", async () => {
    const { store } = await chat("ผมทำงานแถวสีลม นั่ง BTS ไปทำงานทุกวันธรรมดา");
    const note = store.data.memory.find((m) => m.key === "about_user")?.value ?? "";
    expect(note).toMatch(/สีลม|silom/i);
    expect(note).toMatch(/BTS/i);
  });
});
