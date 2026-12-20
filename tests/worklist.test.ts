import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { ChatEvent } from "@/lib/chat-protocol";
import { runChat } from "@/lib/finance/agent";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { buildContext } from "@/lib/finance/prompt";
import { searchTransactions } from "@/lib/finance/queries";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";
import {
  FOR_NOW_KEY,
  WORK_LIST_KEY,
  forNowOf,
  statusOf,
  workListOf,
} from "@/lib/finance/worklist";

const TODAY = "2026-12-20";
const tx = (n: number): Transaction => ({
  id: `t_${n}`,
  date: `2026-11-${String(n).padStart(2, "0")}`,
  amount: 100 + n,
  type: "expense",
  category: "Other",
  subcategory: "",
  merchant: "",
  note: "",
  account: "KBank",
  description: `โอนให้ นาย สมชาย ${n}`,
  source: "statement",
  statementRef: "",
  createdAt: "2026-12-01 10:00:00",
  updatedAt: "",
  status: "active",
});
const data = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  transactions: Array.from({ length: 25 }, (_, i) => tx(i + 1)),
  ...over,
});
const run = (s: Session, name: string, input: object) => {
  const r = runTool(s, name, input, TODAY);
  return { ...r, json: r.isError ? null : JSON.parse(r.content) };
};
const ids = (n: number) => Array.from({ length: n }, (_, i) => `t_${i + 1}`);

describe("going through a list one by one", () => {
  it("keeps the list and how far the user got in Memory, shown in every message's context", () => {
    const s = new Session(data());
    const start = run(s, "work_list", {
      action: "start",
      title: "โอนให้สมชาย",
      ids: ids(25),
    });
    expect(start.json).toMatchObject({ started: true, total: 25 });
    expect(start.json.next[0]).toContain("t_1:");

    const done = run(s, "work_list", {
      action: "done",
      title: null,
      ids: ["t_1"],
    });
    expect(done.json.progress).toBe("1 of 25 done");
    expect(done.json.next[0]).toContain("t_2:"); // the context in this reply still says t_1 is next

    // A later message (any chat history): the context has the list and the next item.
    const context = buildContext(s.data, TODAY);
    expect(context).toContain('"โอนให้สมชาย": 1 of 25 done');
    expect(context).toMatch(/Next:\n- t_2: 2026-11-02 ฿102/);
    expect(context).not.toContain(`${WORK_LIST_KEY}:`); // not repeated as ordinary memory
  });

  it("ends by itself after the last item, and on stop", () => {
    const s = new Session(data());
    run(s, "work_list", { action: "start", title: "a", ids: ["t_1", "t_2"] });
    expect(
      run(s, "work_list", { action: "done", title: null, ids: ["t_1", "t_2"] })
        .json,
    ).toMatchObject({ finished: true });
    expect(workListOf(s.data, TODAY)).toBeUndefined();

    run(s, "work_list", { action: "start", title: "b", ids: ["t_3"] });
    expect(
      run(s, "work_list", { action: "stop", title: null, ids: [] }).json,
    ).toMatchObject({ stopped: true, title: "b" });
    expect(workListOf(s.data, TODAY)).toBeUndefined();
    expect(s.data.memory.find((m) => m.key === WORK_LIST_KEY)?.value).toBe(""); // emptied, never a row deleted
  });

  it("one list at a time: a new one says which unfinished one it replaced", () => {
    const s = new Session(data());
    run(s, "work_list", { action: "start", title: "สมชาย", ids: ids(5) });
    run(s, "work_list", { action: "done", title: null, ids: ["t_1"] });
    const second = run(s, "work_list", {
      action: "start",
      title: "Shopee",
      ids: ["t_9"],
    });
    expect(second.json.replaced).toContain('"สมชาย" (1 of 5 done)');
  });

  it("refuses ids that aren't in the sheet or the list", () => {
    const s = new Session(data());
    expect(
      run(s, "work_list", { action: "start", title: "x", ids: ["t_404"] })
        .isError,
    ).toBe(true);
    run(s, "work_list", { action: "start", title: "x", ids: ["t_1"] });
    expect(
      run(s, "work_list", { action: "done", title: null, ids: ["t_2"] })
        .isError,
    ).toBe(true);
    expect(
      run(s, "save_memory", { key: WORK_LIST_KEY, value: "{}" }).isError,
    ).toBe(true);
  });

  it("is forgotten after a week without use", () => {
    const s = new Session(data());
    run(s, "work_list", { action: "start", title: "x", ids: ["t_1", "t_2"] });
    s.data.memory.find((m) => m.key === WORK_LIST_KEY)!.updatedAt =
      "2026-12-12 09:00:00";
    expect(workListOf(s.data, TODAY)).toBeUndefined();
    s.data.memory.find((m) => m.key === WORK_LIST_KEY)!.updatedAt =
      "2026-12-14 09:00:00";
    expect(workListOf(s.data, TODAY)).toBeDefined();
  });

  it("the ✕ on the bar stops it without the AI, and the phone is told", async () => {
    const s = new Session(data());
    run(s, "work_list", { action: "start", title: "สมชาย", ids: ids(3) });
    const store = new MemoryStore(s.data);
    const events: ChatEvent[] = [];
    await runChat({
      messages: [{ role: "user", content: "หยุดไล่รายการนี้ก่อน" }],
      stopList: true,
      store,
      client: {} as Anthropic,
      send: (e) => events.push(e),
      today: TODAY,
    });
    expect(events[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("สมชาย"),
    });
    expect(events).toContainEqual({ type: "work_list", list: null });
    expect(workListOf(store.data, TODAY)).toBeUndefined();
  });
});

describe("leaving some for later, and instructions for now", () => {
  it("skipped items aren't asked about, and come back when the list ends", () => {
    const s = new Session(data());
    run(s, "work_list", {
      action: "start",
      title: "To review",
      ids: ["t_1", "t_2", "t_3"],
    });
    const skip = run(s, "work_list", {
      action: "skip",
      title: "",
      ids: ["t_2"],
    });
    expect(skip.json.progress).toBe("0 of 3 done, 1 skipped for later");
    expect(skip.json.next.map((l: string) => l.slice(2, 5))).toEqual([
      "t_1",
      "t_3",
    ]);
    const end = run(s, "work_list", {
      action: "done",
      title: "",
      ids: ["t_1", "t_3"],
    });
    expect(end.json).toMatchObject({ finished: true });
    expect(end.json.skipped[0]).toContain("t_2:");
    expect(end.json.note).toMatch(/now, or later/);
  });

  it("a 'for now' note is in every message's context until lifted, and one tied to the list ends with it", () => {
    const s = new Session(data());
    run(s, "work_list", {
      action: "start",
      title: "To review",
      ids: ["t_1", "t_2"],
    });
    run(s, "for_now", {
      action: "add",
      text: "ข้ามของต้าไว้ก่อน",
      with_list: true,
    });
    run(s, "for_now", {
      action: "add",
      text: "ต่ำกว่า 50 ลง Food",
      with_list: false,
    });
    const context = buildContext(s.data, TODAY);
    expect(context).toContain("1. ข้ามของต้าไว้ก่อน");
    expect(context).toContain("2. ต่ำกว่า 50 ลง Food");
    expect(statusOf(s.data, TODAY)?.notes).toEqual([
      "ข้ามของต้าไว้ก่อน",
      "ต่ำกว่า 50 ลง Food",
    ]);

    run(s, "work_list", { action: "done", title: "", ids: ["t_1", "t_2"] }); // the list ends
    expect(forNowOf(s.data, TODAY).map((n) => n.text)).toEqual([
      "ต่ำกว่า 50 ลง Food",
    ]);
    expect(
      run(s, "for_now", { action: "remove", text: "ต่ำกว่า 50 ลง Food" }).json
        .for_now,
    ).toEqual([]);
    expect(statusOf(s.data, TODAY)).toBeNull();
  });

  it("a 'for now' note ends after a week", () => {
    const s = new Session(data());
    s.saveMemory(
      FOR_NOW_KEY,
      JSON.stringify([
        { text: "old", added: "2026-12-12", list: false },
        { text: "new", added: "2026-12-14", list: false },
      ]),
    );
    expect(forNowOf(s.data, TODAY).map((n) => n.text)).toEqual(["new"]);
  });

  it("marks skipped review items in the To review list", () => {
    const review = {
      id: "r_1",
      date: "2026-11-01",
      amount: 159,
      type: "expense" as const,
      description: "โอนให้ ต้า",
      account: "KBank",
      question: "?",
      status: "open" as const,
      createdAt: "",
      resolvedAt: "",
      ref: "",
      source: "statement" as const,
    };
    const s = new Session(
      data({ reviews: [review, { ...review, id: "r_2", amount: 40 }] }),
    );
    run(s, "work_list", {
      action: "start",
      title: "To review",
      ids: ["r_1", "r_2"],
    });
    run(s, "work_list", { action: "skip", title: "", ids: ["r_1"] });
    expect(buildContext(s.data, TODAY)).toMatch(/r_1: .*\(skipped for now\)/);
    expect(buildContext(s.data, TODAY)).not.toMatch(/r_2: .*skipped/);
  });

  it("the ✕ also drops the 'for now' notes", async () => {
    const s = new Session(data());
    run(s, "for_now", { action: "add", text: "ข้ามของต้า", with_list: false });
    const store = new MemoryStore(s.data);
    const events: ChatEvent[] = [];
    await runChat({
      messages: [{ role: "user", content: "หยุดไล่รายการนี้ก่อน" }],
      stopList: true,
      store,
      client: {} as Anthropic,
      send: (e) => events.push(e),
      today: TODAY,
    });
    expect(events).toContainEqual({ type: "work_list", list: null });
    expect(forNowOf(store.data, TODAY)).toEqual([]);
  });
});

describe("show all", () => {
  it("search says how many match in total, goes oldest first, and can return all of them", () => {
    const s = new Session(data());
    const r = run(s, "search_transactions", {
      text: "สมชาย",
      oldest_first: true,
      limit: 300,
    });
    expect(r.json).toMatchObject({ total: 25, count: 25 });
    expect(r.json.transactions[0].id).toBe("t_1");
    const few = run(s, "search_transactions", { text: "สมชาย" });
    expect(few.json).toMatchObject({ total: 25, count: 20 }); // the AI can see it got only part
    expect(
      searchTransactions(s.data.transactions, { limit: 1000 }),
    ).toHaveLength(25);
  });
});
