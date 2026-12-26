import { describe, expect, it } from "vitest";
import { runChat } from "@/lib/finance/agent";
import {
  emptySnapshot,
  type ReviewItem,
  type SharedItem,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { MemoryStore } from "@/lib/finance/store";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-26";
const tx = (id: string, over: Partial<Transaction> = {}): Transaction => ({
  id,
  date: "2026-12-05",
  amount: 100,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "ข้าว",
  account: "Cash",
  description: "",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  ...over,
});
const review = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({
  id,
  date: "2026-12-05",
  amount: 100,
  type: "expense",
  description: "TRF",
  account: "Cash",
  question: "What was this?",
  status: "open",
  createdAt: "",
  resolvedAt: "",
  ref: "",
  source: "statement",
  ...over,
});
const shared = (id: string, over: Partial<SharedItem> = {}): SharedItem => ({
  id,
  date: "2026-12-05",
  person: "Aom",
  description: "",
  amount: 100,
  direction: "they_owe",
  status: "open",
  settledAt: "",
  transactionId: "",
  createdAt: "",
  ...over,
});
const session = (over: Partial<Snapshot> = {}) =>
  new Session({
    ...emptySnapshot(),
    accounts: [
      { name: "Cash", type: "cash", last4: "", statementDay: 0, note: "" },
    ],
    ...over,
  });
const add = (s: Session) =>
  s.addTransaction({
    date: TODAY,
    amount: 60,
    type: "expense",
    category: "Food",
    merchant: "",
    note: "ข้าว",
    account: "Cash",
  }).id;

describe("row ids count up", () => {
  it("starts at 0001 and adds 1 for every row", () => {
    const s = session();
    expect([add(s), add(s), add(s)]).toEqual(["t_0001", "t_0002", "t_0003"]);
  });

  it("goes on from the highest number, whatever the order, and ignores old random ids", () => {
    const old = ["t_k3x9qa", "t_583920", "t_1"].map((id) => tx(id));
    expect(add(session({ transactions: old }))).toBe("t_0001");
    expect(
      add(session({ transactions: [...old, tx("t_0128"), tx("t_0007")] })),
    ).toBe("t_0129");
  });

  it("goes on after 9999", () => {
    const s = session({ transactions: [tx("t_9999")] });
    expect([add(s), add(s)]).toEqual(["t_10000", "t_10001"]);
    expect(add(session({ transactions: [tx("t_10001")] }))).toBe("t_10002");
  });

  it("counts each tab on its own", () => {
    const s = session({
      transactions: [tx("t_0050")],
      reviews: [review("r_0007")],
    });
    const {
      id: _i,
      status: _s,
      createdAt: _c,
      resolvedAt: _r,
      ...r
    } = review("");
    expect(s.addReview(r).id).toBe("r_0008");
    const {
      id: _j,
      status: _t,
      createdAt: _d,
      settledAt: _u,
      ...o
    } = shared("");
    expect(s.recordShared(o).id).toBe("s_0001");
    expect(add(s)).toBe("t_0051");
  });

  it("doesn't give a deleted row's number to a new one while something still names it", () => {
    const s = session({ transactions: [tx("t_0003", { row: 2 })] });
    s.deleteTransaction("t_0003");
    expect(add(s)).toBe("t_0004"); // same reply
    expect(
      add(session({ shared: [shared("s_0001", { transactionId: "t_0009" })] })),
    ).toBe("t_0010");
  });

  it("nor while the chat names it (but a number the user typed doesn't count)", async () => {
    const store = new MemoryStore({
      rules: [
        {
          pattern: "ข้าว",
          match: "exact",
          category: "Food",
          subcategory: "",
          merchant: "",
          type: "expense",
          createdAt: "",
          note: "",
        },
      ],
      memory: [{ key: "default_account", value: "Cash", updatedAt: "" }],
    });
    await runChat({
      messages: [
        { role: "user", content: "delete t_9000" },
        {
          role: "assistant",
          content: "ok\n[deleted t_0012: 2026-12-26 ข้าว ฿60 Food (Cash)]",
        },
        { role: "user", content: "ข้าว 60" },
      ],
      store,
      client: {} as never, // a saved rule: no AI call
      send: () => {},
      today: TODAY,
    });
    expect(store.data.transactions.map((t) => t.id)).toEqual(["t_0013"]);
  });
});

describe("two rows with one id", () => {
  const twins = () =>
    session({
      transactions: [
        tx("t_0129", { note: "กาแฟ", row: 2 }),
        tx("t_0129", { note: "ข้าว", row: 3 }),
      ],
    });

  it("all get new ids, written to their own rows", () => {
    const s = twins();
    expect(s.data.transactions.map((t) => t.id)).toEqual(["t_0130", "t_0131"]);
    expect(
      s.ops.map((o) => o.kind === "update-transaction" && [o.tx.row, o.tx.id]),
    ).toEqual([
      [2, "t_0130"],
      [3, "t_0131"],
    ]);
    expect(s.notes.join()).toContain("t_0129");
  });

  it("refuses the shared id and names both rows; the new id works", () => {
    const s = twins();
    const change = (id: string) =>
      runTool(
        s,
        "delete_rows",
        {
          what: "transaction",
          items: [id],
          move_to: "",
          with_transactions: false,
        },
        TODAY,
      );
    const r = change("t_0129");
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/t_0130: .*กาแฟ.*t_0131: .*ข้าว/);
    expect(s.data.transactions).toHaveLength(2);
    s.userText = "ใช่ ลบเลย";
    expect(change("t_0131").isError).toBe(false);
    // The delete names the id still in the sheet, which is checked again before the row goes.
    expect(s.ops.filter((o) => o.kind === "delete")).toEqual([
      { kind: "delete", tab: "Transactions", row: 3, key: ["t_0129"] },
    ]);
  });

  it("leaves rows without an id alone", () => {
    const s = session({
      transactions: [tx("", { row: 2 }), tx("", { row: 3 })],
    });
    expect(s.ops).toEqual([]);
  });
});
