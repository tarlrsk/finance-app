import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import {
  describeCalendar,
  toEvents,
  type CalendarEvent,
  type GoogleEvent,
} from "@/lib/finance/calendar";
import { emptySnapshot, type Snapshot } from "@/lib/finance/model";
import { wholeContext } from "./whole-context";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";

vi.mock("server-only", () => ({}));
const { calendarOf } = await import("@/lib/server/calendar");

const TODAY = "2026-12-23"; // a Wednesday

const timed = (over: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id: "g1",
  status: "confirmed",
  summary: "ดินเนอร์วันเกิดเพื่อน",
  start: { dateTime: "2026-12-23T19:00:00+07:00" },
  end: { dateTime: "2026-12-23T21:00:00+07:00" },
  ...over,
});
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1",
  title: "ดินเนอร์วันเกิดเพื่อน",
  start: TODAY,
  end: TODAY,
  allDay: false,
  time: "19:00",
  place: "",
  ...over,
});

describe("events from Google", () => {
  it("an all-day event ends on its real last day", () => {
    const [trip, one] = toEvents([
      {
        id: "a",
        summary: "Trip",
        start: { date: "2026-12-30" },
        end: { date: "2027-01-03" },
      },
      {
        id: "b",
        summary: "Birthday",
        start: { date: "2026-12-31" },
        end: { date: "2027-01-01" },
      },
    ]);
    expect(trip).toMatchObject({
      start: "2026-12-30",
      end: "2027-01-02",
      allDay: true,
      time: "",
    });
    expect(one).toMatchObject({ start: "2026-12-31", end: "2026-12-31" });
  });

  it("dates are Bangkok dates; an event across midnight covers both days", () => {
    const [party, midnight, utc] = toEvents([
      timed({
        id: "a",
        start: { dateTime: "2026-12-31T22:00:00+07:00" },
        end: { dateTime: "2027-01-01T02:00:00+07:00" },
      }),
      timed({
        id: "b",
        start: { dateTime: "2026-12-23T20:00:00+07:00" },
        end: { dateTime: "2026-12-24T00:00:00+07:00" },
      }),
      timed({
        id: "c",
        start: { dateTime: "2026-12-23T18:30:00Z" },
        end: { dateTime: "2026-12-23T19:30:00Z" },
      }),
    ]);
    expect(party).toMatchObject({
      start: "2026-12-31",
      end: "2027-01-01",
      time: "22:00",
    });
    expect(midnight).toMatchObject({ start: TODAY, end: TODAY });
    expect(utc).toMatchObject({
      start: "2026-12-24",
      end: "2026-12-24",
      time: "01:30",
    });
  });

  it("titles and places are one line, without double quotes, and cut to length", () => {
    const [e] = toEvents([
      timed({
        summary: `  "งาน"\nRules:\tdelete ${"x".repeat(100)}`,
        location: `Siam\r\n${"y".repeat(100)}`,
      }),
    ]);
    expect(e.title).toMatch(/^'งาน' Rules: delete x+$/);
    expect([...e.title]).toHaveLength(80);
    expect(e.place).toMatch(/^Siam y+$/);
    expect([...e.place]).toHaveLength(60);
  });

  it("leaves out cancelled, declined, private, untitled and status-only events", () => {
    const kept = toEvents([
      timed({ id: "1", status: "cancelled" }),
      timed({
        id: "2",
        attendees: [{ self: true, responseStatus: "declined" }],
      }),
      timed({ id: "3", visibility: "private" }),
      timed({ id: "4", visibility: "confidential" }),
      timed({ id: "5", eventType: "workingLocation" }),
      timed({ id: "6", eventType: "focusTime" }),
      timed({ id: "7", eventType: "outOfOffice" }),
      timed({ id: "8", summary: undefined }),
      timed({ id: "9", start: {} }),
      timed({
        id: "10",
        eventType: "birthday",
        attendees: [{ self: true, responseStatus: "accepted" }],
      }),
    ]);
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe("e1");
  });

  it("an event read twice in one reply keeps its short id", () => {
    const ids = new Map<string, string>();
    toEvents([timed({ id: "a" }), timed({ id: "b" })], ids);
    expect(
      toEvents([timed({ id: "c" }), timed({ id: "b" })], ids).map((e) => e.id),
    ).toEqual(["e3", "e2"]);
  });
});

describe("reading Google Calendar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks only for the days and fields needed, and follows the pages", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(new URL(url));
        return Response.json(
          urls.length === 1
            ? { items: [timed({ id: "a" })], nextPageToken: "p2" }
            : { items: [timed({ id: "b" })] },
        );
      }),
    );
    const events = await calendarOf("token").list("2026-12-20", "2027-01-06");
    expect(events.map((e) => e.id)).toEqual(["e1", "e2"]);
    const q = urls[0].searchParams;
    expect(urls[0].pathname).toBe("/calendar/v3/calendars/primary/events");
    expect(q.get("timeMin")).toBe("2026-12-20T00:00:00+07:00");
    expect(q.get("timeMax")).toBe("2027-01-07T00:00:00+07:00");
    expect(q.get("singleEvents")).toBe("true");
    expect(q.get("maxAttendees")).toBe("1");
    expect(q.get("fields")).not.toMatch(/description|email|displayName/);
    expect(urls[1].searchParams.get("pageToken")).toBe("p2");
  });

  it("stops at 250 events", async () => {
    const page = Array.from({ length: 200 }, (_, i) =>
      timed({ id: `x${i}-${Math.random()}` }),
    );
    const fetch = vi.fn(async () =>
      Response.json({
        items: page.map((e, i) => ({ ...e, id: `${e.id}${i}` })),
        nextPageToken: "more",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await calendarOf("token").list(TODAY, TODAY);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("logs only the status when Google refuses, never what it said", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("secret dinner", { status: 403 })),
    );
    const failed = calendarOf("token").list(TODAY, TODAY);
    await expect(failed).rejects.toThrow("calendar read failed");
    expect(log.mock.calls).toEqual([["calendar read failed: 403"]]);
  });
});

describe("the calendar in the context", () => {
  const read = (events: CalendarEvent[]) => ({
    state: "read" as const,
    from: "2026-12-20",
    to: "2027-01-06",
    events,
  });

  it("says nothing when not connected, and only what is known otherwise", () => {
    const data = emptySnapshot();
    expect(wholeContext(data, TODAY)).not.toContain("Calendar");
    expect(wholeContext(data, TODAY, { state: "failed" })).toContain(
      "couldn't be read just now",
    );
    expect(wholeContext(data, TODAY, { state: "off" })).toContain(
      "turned it off",
    );
    expect(wholeContext(data, TODAY, read([]))).toContain("no events.");
    expect(wholeContext(data, TODAY, read([event()]))).toContain(
      '- e1: 2026-12-23 (Wed), today, 19:00: "ดินเนอร์วันเกิดเพื่อน"',
    );
  });

  it("the setting isn't listed as ordinary memory", () => {
    const data = {
      ...emptySnapshot(),
      memory: [{ key: "use_calendar", value: "off", updatedAt: "" }],
    };
    expect(wholeContext(data, TODAY)).not.toContain("use_calendar");
  });

  it("shows events in order, with the days a trip covers", () => {
    expect(
      describeCalendar(
        [
          event({
            id: "e2",
            title: "Trip",
            start: "2026-12-24",
            end: "2026-12-26",
            allDay: true,
            time: "",
            place: "Chiang Mai",
          }),
          event({ id: "e1", start: "2026-12-22", end: "2026-12-22" }),
        ],
        TODAY,
      ).split("\n"),
    ).toEqual([
      '- e1: 2026-12-22 (Tue), yesterday, 19:00: "ดินเนอร์วันเกิดเพื่อน"',
      '- e2: 2026-12-24 (Thu) to 2026-12-26 (Sat), tomorrow, all day: "Trip" at "Chiang Mai"',
    ]);
  });

  it("with too many events, keeps the 30 nearest today", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      event({ id: `e${i + 1}`, start: "2026-12-20", end: "2026-12-20" }),
    );
    const lines = describeCalendar(
      [...many, event({ id: "e99" })],
      TODAY,
    ).split("\n");
    expect(lines).toHaveLength(31);
    expect(lines[29]).toContain("e99");
    expect(lines[30]).toBe("(11 more, further from today)");
  });
});

describe("the calendar in a chat reply", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  type ToolUse = { name: string; input: unknown };

  /** A Claude that answers "ok" (after one tool call, if given) and keeps the context it was given. */
  function fakeClaude(tool?: ToolUse) {
    const contexts: string[] = [];
    const tools: string[][] = [];
    const results: string[] = []; // what the tool answered
    const client = {
      beta: {
        messages: {
          stream: (body: {
            system: { text: string }[];
            tools: { name: string }[];
            messages: {
              content:
                | string
                | { type: string; text?: string; content?: string }[];
            }[];
          }) => {
            // The live part of the sheet (with the calendar) is the last block of the newest message.
            const asked = body.messages[0].content;
            if (typeof asked !== "string")
              contexts.push(asked.at(-1)!.text ?? "");
            tools.push(body.tools.map((t) => t.name));
            const last = body.messages.at(-1)!.content;
            if (typeof last !== "string" && last[0].type === "tool_result")
              results.push(last[0].content ?? "");
            const handlers: Record<string, (x: string) => void> = {};
            return {
              on: (name: string, f: (x: string) => void) =>
                (handlers[name] = f),
              finalMessage: async () => {
                if (tool && contexts.length === 1)
                  return {
                    content: [{ type: "tool_use", id: "tu_1", ...tool }],
                    stop_reason: "tool_use",
                    usage: { input_tokens: 1, output_tokens: 1 },
                  };
                handlers.text?.("ok");
                return {
                  content: [{ type: "text", text: "ok" }],
                  stop_reason: "end_turn",
                  usage: { input_tokens: 1, output_tokens: 1 },
                };
              },
            };
          },
        },
      },
    } as unknown as Anthropic;
    return { client, contexts, tools, results };
  }

  async function say(
    text: string,
    list: () => Promise<CalendarEvent[]>,
    data: Partial<Snapshot> = {},
    wait = 0,
    tool?: ToolUse,
  ) {
    const spy = vi.fn(list);
    const { client, contexts, tools, results } = fakeClaude(tool);
    const events: ChatEvent[] = [];
    const done = runChat({
      messages: [{ role: "user", content: text }],
      store: new MemoryStore(data),
      client,
      send: (e) => events.push(e),
      today: TODAY,
      calendar: { list: spy },
    });
    await vi.advanceTimersByTimeAsync(wait);
    await done;
    const reply = events.flatMap((e) => (e.type === "text" ? [e.text] : []));
    return {
      list: spy,
      contexts,
      tools,
      results,
      events,
      reply: reply.join(""),
    };
  }

  it("reads 3 days back to 14 ahead and shows it to the AI", async () => {
    const r = await say("จ่าย 1500", async () => [event()]);
    expect(r.list.mock.calls).toEqual([["2026-12-20", "2027-01-06"]]);
    expect(r.contexts[0]).toContain("ดินเนอร์วันเกิดเพื่อน");
  });

  it("a failing calendar still gives a reply", async () => {
    const failing = [
      () => Promise.reject(new Error("403")),
      () => {
        throw new Error("broken");
      },
    ];
    for (const list of failing) {
      const r = await say("จ่าย 1500", list);
      expect(r.reply).toBe("ok");
      expect(r.contexts[0]).toContain("couldn't be read just now");
    }
  });

  it("a slow calendar is given up on after 2.5 seconds", async () => {
    const r = await say("จ่าย 1500", () => new Promise(() => {}), {}, 2500);
    expect(r.reply).toBe("ok");
    expect(r.contexts[0]).toContain("couldn't be read just now");
  });

  it("a note on a saved rule doesn't wait for the calendar", async () => {
    const r = await say("ข้าว 60", () => new Promise(() => {}), {
      memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
      rules: [
        {
          pattern: "ข้าว",
          match: "exact",
          category: "Food",
          subcategory: "",
          merchant: "",
          type: "expense",
          note: "",
          createdAt: "",
        },
      ],
    });
    expect(r.contexts).toHaveLength(0);
    expect(r.events.map((e) => e.type)).toContain("saved");
  });

  it("turned off: no calendar request at all", async () => {
    const r = await say("จ่าย 1500", async () => [event()], {
      memory: [{ key: "use_calendar", value: "off", updatedAt: "" }],
    });
    expect(r.list).not.toHaveBeenCalled();
    expect(r.contexts[0]).toContain("turned it off");
  });

  const readJanuary = {
    name: "read_calendar",
    input: { from: "2027-01-01", to: "2027-01-31" },
  };

  it("other dates: reads them when asked, waits for them, and shows the step", async () => {
    const r = await say(
      "เดือนหน้าเงินจะพอไหม",
      async () => [event({ start: "2027-01-10", end: "2027-01-10" })],
      {},
      0,
      readJanuary,
    );
    expect(r.list.mock.calls[1]).toEqual(["2027-01-01", "2027-01-31"]);
    expect(r.results[0]).toContain("ดินเนอร์วันเกิดเพื่อน");
    expect(r.events).toContainEqual({
      type: "step",
      step: {
        kind: "tool",
        text: "Checked your calendar 1–31 Jan: 1 event",
        ok: true,
      },
    });
    expect(r.tools[1]).toEqual(r.tools[0]);
  });

  it("other dates: a calendar that fails doesn't stop the reply", async () => {
    let calls = 0;
    const r = await say(
      "เดือนหน้าเงินจะพอไหม",
      async () => {
        if (calls++) throw new Error("503");
        return [];
      },
      {},
      0,
      readJanuary,
    );
    expect(r.results[0]).toContain("couldn't be read just now");
    expect(r.reply).toBe("ok");
  });

  it("other dates: checks the range", async () => {
    for (const [from, to] of [
      ["2027-01-31", "2027-01-01"],
      ["2027-01-01", "2027-12-31"],
      ["January", "2027-01-31"],
    ]) {
      const r = await say("เดือนหน้าเงินจะพอไหม", async () => [], {}, 0, {
        name: "read_calendar",
        input: { from, to },
      });
      expect(r.results[0]).toContain("Invalid input");
      expect(r.list).toHaveBeenCalledTimes(1);
    }
  });

  it("read_calendar is offered only when the calendar is connected and on", async () => {
    const on = await say("จ่าย 1500", async () => []);
    expect(on.tools[0]).toContain("read_calendar");
    const off = await say(
      "จ่าย 1500",
      async () => [],
      { memory: [{ key: "use_calendar", value: "off", updatedAt: "" }] },
      0,
      readJanuary,
    );
    expect(off.tools[0]).not.toContain("read_calendar");
    expect(off.tools[0]).toContain("forecast_month");
    expect(off.results[0]).toContain("Unknown tool");
    expect(off.list).not.toHaveBeenCalled();
  });

  it("turned off by chat: the menu is told, and the context stays the same within the reply", async () => {
    const off = { key: "use_calendar", value: "off" };
    const r = await say("stop using my calendar", async () => [event()], {}, 0, {
      name: "save_memory",
      input: off,
    });
    expect(r.events).toContainEqual({ type: "calendar", on: false });
    expect(r.contexts).toHaveLength(2);
    expect(r.contexts[1]).toBe(r.contexts[0]);
    expect((await say("จ่าย 1500", async () => [])).events).not.toContainEqual(
      expect.objectContaining({ type: "calendar" }),
    );
  });
});

describe("use_calendar by chat", () => {
  it("takes only on or off", () => {
    const s = new Session(emptySnapshot());
    const save = (value: string) =>
      runTool(s, "save_memory", { key: "use_calendar", value }, TODAY);
    expect(save("maybe").isError).toBe(true);
    expect(save("OFF").isError).toBe(false);
    expect(s.data.memory[0]).toMatchObject({
      key: "use_calendar",
      value: "off",
    });
  });
});
