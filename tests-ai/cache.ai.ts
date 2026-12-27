// AI check: the next message reads the chat and the sheet's lasting part from Claude's cache, also after a
// transaction was saved in between, and the answer uses the live numbers. And simple messages on Haiku.
import { appendFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { TODAY, chat, saved, withDefault } from "./helpers";

type Msg = { role: "user" | "assistant"; content: string };
type Line = { calls: number; input: number; cacheWrite: number; cacheRead: number; output: number; usd: number };

/** The token counts the server logs for a reply. */
async function usageOf<T>(run: () => Promise<T>): Promise<[T, Line]> {
  const log = vi.spyOn(console, "log");
  try {
    const result = await run();
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("ai-usage "))!;
    const usage = JSON.parse(line.slice("ai-usage ".length)) as Line;
    appendFileSync("tests-ai/.usage.log", `cache\t${line}\n`);
    return [result, usage];
  } finally {
    log.mockRestore();
  }
}

describe("cache", { concurrent: false }, () => {
  it("a saved transaction doesn't make Claude read the chat again", async () => {
    // A chat of some length, new on every run so that nothing of it is in the cache yet.
    const plan = "We talked about the trip, the hotel, the food budget and what to leave out if money gets tight. ";
    const history: Msg[] = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: `(${Date.now()}) ${i}: ${plan.repeat(12)}`,
    }));
    const first: Msg = { role: "user", content: "What is my total spending this month so far? One short line." };
    const lunch = saved({ id: "t_1", amount: 1200 });
    const [one, before] = await usageOf(() => chat([...history, first], { ...withDefault(), transactions: [lunch] }));
    expect(one.reply.replace(/,/g, "")).toContain("1200");

    const [two, after] = await usageOf(() =>
      chat([...history, first, { role: "assistant", content: one.reply }, { role: "user", content: "And now? One short line." }], {
        ...withDefault(),
        transactions: [lunch, saved({ id: "t_2", amount: 345, note: "BTS", category: "Transport" })],
      }),
    );
    expect(two.route).toEqual({ type: "route", route: "sonnet" });
    expect(two.reply.replace(/,/g, "")).toContain("1545"); // the live number, not the one said before
    const seen = JSON.stringify({ before, after });
    expect(after.cacheWrite, seen).toBeLessThan(before.cacheWrite / 2);
    expect(after.cacheRead / after.calls, seen).toBeGreaterThan(before.cacheWrite / before.calls / 2);
  });

  it.each([
    ["ช่วยจดข้าวมันไก่ 60 หน่อย", 60],
    ["ช่วยบันทึกค่าไฟ 850", 850],
  ])("%s is recorded by Haiku", async (text, amount) => {
    const { tx, route } = await chat(text);
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ amount, date: TODAY, account: "Cash" });
  });

  it("thanks gets a short reply and changes nothing", async () => {
    const { tx, reply, route } = await chat(
      [
        { role: "user", content: "ข้าว 60" },
        { role: "assistant", content: `บันทึกแล้ว ✓\n[saved t_abc123: ${TODAY} ข้าว ฿60 Food (Cash)]` },
        { role: "user", content: "ขอบคุณครับ" },
      ],
      { ...withDefault(), transactions: [saved({})] },
    );
    expect(route).toEqual({ type: "route", route: "haiku" });
    expect(tx).toHaveLength(1);
    expect(reply.length).toBeGreaterThan(0);
    expect(reply.length).toBeLessThan(200);
  });
});
