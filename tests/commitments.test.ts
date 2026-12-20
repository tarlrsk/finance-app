import { describe, expect, it } from "vitest";
import {
  describeCommitments,
  lastPaymentFrom,
  paymentsLeft,
  summarize,
  type Commitment,
} from "@/lib/finance/commitments";
import { emptySnapshot, type Transaction } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { runTool } from "@/lib/finance/tools";

const c = (over: Partial<Commitment>): Commitment => ({
  name: "Netflix",
  kind: "subscription",
  amount: 419,
  every: "month",
  dueDay: 5,
  dueMonth: 0,
  account: "",
  lastPayment: "",
  owedTotal: 0,
  status: "active",
  note: "",
  updatedAt: "",
  ...over,
});
const TODAY = "2026-12-20";

describe("commitments (worked out by code)", () => {
  it("counts payments left from this month when its payment is still to come", () => {
    expect(lastPaymentFrom(10, 25, TODAY)).toBe("2027-09"); // due on the 25th: December still to pay
    expect(lastPaymentFrom(10, 10, TODAY)).toBe("2027-10"); // due on the 10th: December paid, from January
    expect(paymentsLeft(c({ dueDay: 25, lastPayment: "2027-09" }), TODAY)).toBe(
      10,
    );
  });

  it("totals per month with yearly ones spread, lists what is due and what ends", () => {
    const data = {
      ...emptySnapshot(),
      commitments: [
        c({}),
        c({
          name: "AIA",
          kind: "insurance",
          amount: 19_986,
          every: "year",
          dueMonth: 12,
          dueDay: 15,
        }),
        c({
          name: "iPhone",
          kind: "installment",
          amount: 2_685,
          dueDay: 10,
          lastPayment: "2027-01",
        }),
        c({
          name: "Pay back Dad",
          kind: "debt",
          amount: 3_817,
          owedTotal: 47_000,
          lastPayment: "2027-04",
        }),
        c({
          name: "Old gym",
          kind: "membership",
          amount: 1_400,
          status: "ended",
        }),
        c({ name: "Old phone plan", amount: 500, lastPayment: "2026-11" }), // finished last month
      ],
    };
    const s = summarize(data, TODAY);
    expect(Math.round(s.monthly)).toBe(419 + 1_666 + 2_685 + 3_817);
    expect(s.dueThisMonth.map((d) => d.name)).toEqual([
      "Netflix",
      "Pay back Dad",
      "iPhone",
      "AIA",
    ]);
    expect(s.ending).toEqual([
      { name: "iPhone", amount: 2_685, lastPayment: "2027-01", left: 1 },
    ]);
    expect(s.owed).toEqual([{ name: "Pay back Dad", total: 47_000 }]);

    const text = describeCommitments(data, TODAY, 47_000);
    expect(text).toMatch(/Total per month: ฿8,587/);
    expect(text).toMatch(/about ฿38,414 left per month after commitments/);
    expect(text).toMatch(
      /iPhone, last payment Jan 2027 → ฿2,685\/month free from Feb 2027/,
    );
  });

  it("lists regular payments in the sheet that aren't commitments yet", () => {
    const tx = (date: string, merchant: string, amount: number): Transaction =>
      ({
        id: `t_${date}${merchant}`,
        date,
        amount,
        type: "expense",
        category: "Bills",
        subcategory: "",
        merchant,
        note: "",
        account: "KBank",
        source: "statement",
        statementRef: "",
        description: "",
        createdAt: "",
        updatedAt: "",
        status: "active",
      }) as Transaction;
    const transactions = [
      "2026-09-05",
      "2026-10-05",
      "2026-11-05",
      "2026-12-05",
    ].flatMap((d) => [tx(d, "Netflix", 419), tx(d, "Spotify", 149)]);
    const data = { ...emptySnapshot(), transactions, commitments: [c({})] };
    expect(summarize(data, TODAY).notListed.map((r) => r.label)).toEqual([
      "Spotify",
    ]);
  });
});

describe("save_commitment", () => {
  const run = (s: Session, input: object) =>
    JSON.parse(runTool(s, "save_commitment", input, TODAY).content);
  const base = {
    new_name: "",
    kind: "installment",
    every: "month",
    due_day: 10,
    due_month: 0,
    account: "",
    payments_left: 0,
    last_payment: "",
    owed_total: 0,
    status: "active",
    note: "",
  };

  it("adds one from payments left, and an update keeps what isn't given", () => {
    const s = new Session({ ...emptySnapshot() });
    expect(
      run(s, { ...base, name: "iPhone", amount: 2685, payments_left: 2 }),
    ).toMatchObject({
      created: true,
      last_payment: "2027-02", // December's paid (due the 10th): Jan and Feb
      payments_left: 2,
    });
    expect(
      run(s, {
        ...base,
        name: "iphone",
        amount: 2685,
        note: "on the KTC card",
      }),
    ).toMatchObject({ created: false });
    expect(s.data.commitments).toHaveLength(1);
    expect(s.data.commitments[0]).toMatchObject({
      name: "iPhone",
      lastPayment: "2027-02",
      dueDay: 10,
      note: "on the KTC card",
    });
  });

  it("refuses an unknown account and a missing amount", () => {
    const s = new Session({ ...emptySnapshot() });
    expect(
      runTool(
        s,
        "save_commitment",
        { ...base, name: "Gym", amount: 1400, account: "SCB" },
        TODAY,
      ).content,
    ).toMatch(/Unknown account/);
    expect(
      runTool(s, "save_commitment", { ...base, name: "Gym", amount: 0 }, TODAY)
        .content,
    ).toMatch(/amount is required/);
  });

  it("is deleted only with the user's yes", () => {
    const s = new Session({ ...emptySnapshot(), commitments: [c({ row: 2 })] });
    s.userText = "what do I pay every month?";
    expect(
      runTool(
        s,
        "delete_rows",
        {
          what: "commitment",
          items: ["Netflix"],
          move_to: "",
          with_transactions: false,
        },
        TODAY,
      ).content,
    ).toMatch(/confirm first/);
    s.userText = "yes delete it";
    runTool(
      s,
      "delete_rows",
      {
        what: "commitment",
        items: ["Netflix"],
        move_to: "",
        with_transactions: false,
      },
      TODAY,
    );
    expect(s.data.commitments).toHaveLength(0);
  });
});
