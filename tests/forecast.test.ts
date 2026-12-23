import { describe, expect, it } from "vitest";
import type { Commitment } from "@/lib/finance/commitments";
import {
  forecast,
  forecastResult,
  type ForecastEvent,
} from "@/lib/finance/forecast";
import {
  emptySnapshot,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";
import { routeMessage } from "@/lib/finance/notes";
import { Session } from "@/lib/finance/session";
import { describeStep } from "@/lib/finance/steps";
import { runTool } from "@/lib/finance/tools";

const TODAY = "2026-12-20";
let n = 0;
const tx = (
  date: string,
  amount: number,
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t_${n++}`,
  date,
  amount,
  type: "expense",
  category: "Food",
  subcategory: "",
  merchant: "",
  note: "ข้าว",
  account: "Cash",
  source: "note",
  statementRef: "",
  createdAt: "",
  updatedAt: "",
  status: "active",
  description: "",
  ...over,
});
const commitment = (over: Partial<Commitment>): Commitment => ({
  name: "ค่าเช่าห้อง",
  kind: "bill",
  amount: 8000,
  every: "month",
  dueDay: 25,
  dueMonth: 0,
  account: "",
  lastPayment: "",
  owedTotal: 0,
  status: "active",
  note: "",
  updatedAt: "",
  ...over,
});
const event = (over: Partial<ForecastEvent> = {}): ForecastEvent => ({
  title: "งานแต่งพี่บี",
  start: "2026-12-27",
  end: "2026-12-27",
  low: 1000,
  high: 2000,
  ...over,
});
const salary = (date: string) =>
  tx(date, 40_000, { type: "income", category: "Salary", note: "เงินเดือน" });
const rent = (date: string) =>
  tx(date, 8000, { category: "Bills", note: "ค่าเช่าห้อง" });

// Everyday: Sep ฿400 a day, Oct and Nov ฿300 → ฿300. Rent is paid on the 25th, salary comes on the 28th.
const history = () => [
  tx("2026-09-01", 12_000),
  tx("2026-10-01", 9_300),
  tx("2026-11-01", 9_000),
  ...["2026-09", "2026-10", "2026-11"].flatMap((m) => [
    rent(`${m}-25`),
    salary(`${m}-28`),
  ]),
];
const data = (over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptySnapshot(),
  transactions: [...history(), tx("2026-12-10", 5000)],
  commitments: [commitment({})],
  ...over,
});
const look = (d: Snapshot, events: ForecastEvent[] = [], month = "2026-12") =>
  forecast(d, TODAY, month, events);

describe("forecast (added up by code)", () => {
  it("spent + bills to come + everyday + events, against income", () => {
    const f = look(data(), [event()]);
    expect(f.daysLeft).toBe(12);
    expect(f.spent).toBe(5000);
    expect(f.bills).toEqual([
      { name: "ค่าเช่าห้อง", amount: 8000, date: "2026-12-25" },
    ]);
    expect(f.everyday).toMatchObject({ perDay: 300, total: 3600 });
    expect(f.total).toEqual({ low: 17_600, high: 18_600 });
    expect(f.against).toEqual({ kind: "income", amount: 40_000 });
    expect(f.left).toEqual({ low: 21_400, high: 22_400 });
    expect(forecastResult(f).enough).toBe("yes");
  });

  it("the Total budget comes before income", () => {
    const budget = (amount: number) =>
      forecastResult(
        look(
          data({ budgets: [{ category: "total", amount, note: "" }] }),
          [event()],
        ),
      );
    expect(budget(18_000)).toMatchObject({
      compared_with: { amount: 18_000 },
      left_if_events_cost_most: -600,
      left_if_events_cost_least: 400,
      enough: "depends",
    });
    expect(budget(17_000).enough).toBe("no");
  });

  it("without a budget and income there is nothing to compare with", () => {
    const d = data();
    d.transactions = d.transactions.filter((t) => t.type !== "income");
    const r = forecastResult(look(d));
    expect(r.compared_with).toBeNull();
    expect(r).not.toHaveProperty("enough");
    expect(r.notes.join()).toContain("nothing to compare with");
  });

  it("without a full month of data it says so instead of guessing", () => {
    const d = data({ transactions: [tx("2026-11-15", 500), rent("2026-11-25")] });
    const f = look(d, [event()]);
    expect(f.everyday).toBeNull();
    expect(f.total).toBeNull();
    const r = forecastResult(f);
    expect(r).not.toHaveProperty("total_low");
    expect(r).not.toHaveProperty("enough");
    expect(r.notes[0]).toContain("no full month of data");
    expect(r.events).toMatchObject({ low: 1000, high: 2000 });
  });

  it("what was already spent today isn't counted twice", () => {
    const d = data();
    d.transactions.push(tx(TODAY, 200));
    expect(look(d).everyday!.total).toBe(300 * 11 + 100);
    d.transactions.push(tx(TODAY, 5000));
    expect(look(d).everyday!.total).toBe(300 * 11);
  });
});

describe("commitments in a forecast", () => {
  const bills = (over: Partial<Commitment>, ...paid: Transaction[]) => {
    const d = data({ commitments: [commitment(over)] });
    d.transactions.push(...paid);
    return look(d);
  };

  it("due today or tomorrow is still to come", () => {
    expect(bills({ dueDay: 20 }).billsTotal).toBe(8000);
    expect(bills({ dueDay: 21 }).billsTotal).toBe(8000);
  });

  it("paid already (also early) is not counted again", () => {
    expect(bills({ dueDay: 20 }, rent(TODAY)).billsTotal).toBe(0);
    const early = bills({}, rent("2026-12-18"));
    expect(early.billsTotal).toBe(0);
    expect(early.spent).toBe(13_000);
  });

  it("due earlier but not in the sheet: told, not counted", () => {
    const f = bills({ dueDay: 5 });
    expect(f.billsTotal).toBe(0);
    expect(f.notInSheet).toHaveLength(1);
    expect(forecastResult(f).notes.join()).toContain(
      "ค่าเช่าห้อง ฿8,000 (2026-12-05)",
    );
  });

  it("a payment is known by its name, or by its amount near the due day", () => {
    const electricity = { name: "ค่าไฟ", amount: 1200, dueDay: 25 };
    const pay = (date: string, amount: number, note: string) =>
      bills(electricity, tx(date, amount, { note })).billsTotal;
    expect(pay("2026-12-19", 900, "จ่ายค่าไฟบ้าน")).toBe(0);
    expect(pay("2026-12-20", 1200, "MEA")).toBe(0);
    expect(pay("2026-12-02", 1200, "รองเท้า")).toBe(1200); // same amount, wrong time
    expect(pay("2026-12-19", 60, "หลอดไฟ ค่าไฟ")).toBe(1200); // the name, but far from the amount
  });

  it("one payment pays one commitment", () => {
    const d = data({
      commitments: [
        commitment({ name: "AAA", amount: 500, dueDay: 20 }),
        commitment({ name: "BBB", amount: 500, dueDay: 20 }),
      ],
    });
    d.transactions.push(tx(TODAY, 500, { note: "โอน" }));
    expect(look(d).billsTotal).toBe(500);
  });

  it("day 31 in a short month, ended ones, last payments and yearly ones", () => {
    const at = (over: Partial<Commitment>, month: string) =>
      look(data({ commitments: [commitment(over)] }), [], month).bills.map(
        (b) => b.date,
      );
    expect(at({ dueDay: 31 }, "2027-02")).toEqual(["2027-02-28"]);
    expect(at({ status: "ended" }, "2026-12")).toEqual([]);
    expect(at({ lastPayment: "2026-12" }, "2026-12")).toHaveLength(1);
    expect(at({ lastPayment: "2026-12" }, "2027-01")).toEqual([]);
    const yearly = { every: "year" as const, dueMonth: 1, dueDay: 15 };
    expect(at(yearly, "2026-12")).toEqual([]);
    expect(at(yearly, "2027-01")).toEqual(["2027-01-15"]);
    expect(at({ dueDay: 0 }, "2027-01")).toEqual([""]);
    const lost = look(
      data({ commitments: [commitment({ every: "year", dueMonth: 0 })] }),
    );
    expect(lost.billsTotal).toBe(0);
    expect(lost.noMonth).toEqual(["ค่าเช่าห้อง"]);
  });

  it("savings and debts count against income, not against a spending budget", () => {
    const saving = commitment({
      name: "ออมกองทุน",
      kind: "saving",
      amount: 5000,
      dueDay: 28,
    });
    const d = data({ commitments: [commitment({}), saving] });
    const byIncome = look(d);
    expect(byIncome.total!.low).toBe(16_600);
    expect(byIncome.left!.low).toBe(40_000 - 16_600 - 5000);
    const byBudget = look({
      ...d,
      budgets: [{ category: "Total", amount: 20_000, note: "" }],
    });
    expect(byBudget.left!.low).toBe(20_000 - 16_600);
    // Already moved this month: still money that is gone from the income, and not spending.
    d.transactions.push(
      tx("2026-12-18", 5000, { category: "Transfer", note: "ออมกองทุน" }),
    );
    expect(look(d).left).toEqual(byIncome.left);
    expect(look(d).spent).toBe(5000);
  });
});

describe("months that start on payday", () => {
  const starting = (value: string) =>
    data({ memory: [{ key: "month_start_day", value, updatedAt: "" }] });

  it("on the 25th: the month ends on the 24th, the rent of the 25th belongs to the next", () => {
    const f = look(starting("25"), [event()]);
    expect([f.from, f.to, f.daysLeft]).toEqual(["2026-11-25", "2026-12-24", 5]);
    expect(f.billsTotal).toBe(0);
    expect(f.spent).toBe(13_000); // with the rent paid on 25 Nov
    expect(f.leftOut).toEqual([
      { title: "งานแต่งพี่บี", why: "not in this month" },
    ]);
    const next = look(starting("25"), [event()], "2027-01");
    expect([next.from, next.to, next.daysLeft, next.spent]).toEqual([
      "2026-12-25",
      "2027-01-24",
      31,
      0,
    ]);
    expect(next.billsTotal).toBe(8000);
    expect(next.eventsHigh).toBe(2000);
  });

  it("on the last day", () => {
    const f = look(starting("last"));
    expect([f.from, f.to, f.daysLeft]).toEqual(["2026-11-30", "2026-12-30", 11]);
    expect(f.bills.map((b) => b.date)).toEqual(["2026-12-25"]);
  });

  it("rent due on the first day and paid a day early isn't still to come", () => {
    const d = starting("25");
    d.transactions.push(rent("2026-12-24"));
    const f = forecast(d, "2026-12-25", "2027-01", []);
    expect(f.billsTotal).toBe(0);
  });
});

describe("events in a forecast", () => {
  it("leaves out what is paid, over, or in another month", () => {
    const f = look(data(), [
      event({ title: "ทริปเชียงใหม่ จ่ายแล้ว" }),
      event({ title: "Concert (paid)" }),
      event({ title: "Concert (not paid yet)", low: 10, high: 20 }),
      event({ title: "Dinner", start: "2026-12-18", end: "2026-12-18" }),
      event({ title: "January", start: "2027-01-02", end: "2027-01-02" }),
      event({ title: "Trip", start: "2026-12-19", end: "2026-12-22", low: 5, high: 6 }),
    ]);
    expect(f.leftOut.map((x) => x.why)).toEqual([
      "already paid",
      "already paid",
      "already over (what it cost is in the sheet)",
      "not in this month",
    ]);
    expect([f.eventsLow, f.eventsHigh]).toEqual([15, 26]);
  });
});

describe("the forecast_month tool", () => {
  const wedding = {
    event_id: "e1",
    title: "whatever",
    date: "",
    low: 1000,
    high: 2000,
  };
  const session = () => {
    const s = new Session(data());
    s.shownEvents.set("e1", {
      id: "e1",
      title: "งานแต่งพี่บี",
      start: "2026-12-27",
      end: "2026-12-27",
      allDay: true,
      time: "",
      place: "",
    });
    return s;
  };
  const run = (events: object[], month = "", s = session()) =>
    runTool(s, "forecast_month", { month, events }, TODAY);

  it("uses the calendar's own title and date, and counts an event once", () => {
    const r = JSON.parse(run([wedding, wedding]).content);
    expect(r.events).toEqual({
      low: 1000,
      high: 2000,
      items: [
        { title: "งานแต่งพี่บี", date: "2026-12-27", low: 1000, high: 2000 },
      ],
    });
    expect(r).toMatchObject({ month: "2026-12", total_low: 17_600 });
  });

  it("refuses an event that wasn't shown, a past month and a wrong range", () => {
    expect(run([{ ...wedding, event_id: "e9" }]).content).toContain(
      "No calendar event e9",
    );
    expect(run([], "2026-11").isError).toBe(true);
    expect(run([], "2028-01").isError).toBe(true);
    expect(run([{ ...wedding, low: 3000 }]).isError).toBe(true);
    expect(run([{ ...wedding, event_id: "", date: "soon" }]).isError).toBe(true);
  });

  it("takes something the user only mentioned, and changes nothing in the sheet", () => {
    const s = session();
    const before = structuredClone(s.ops);
    const phone = {
      event_id: "",
      title: "มือถือ",
      date: "2026-12-22",
      low: 9000,
      high: 9000,
    };
    const r = run([phone], "", s);
    expect(JSON.parse(r.content).events.high).toBe(9000);
    expect(s.ops).toEqual(before);
    expect(describeStep("forecast_month", {}, r).text).toBe(
      "Worked out Dec: about ฿25,600 in all",
    );
    expect(describeStep("forecast_month", {}, run([wedding])).text).toBe(
      "Worked out Dec: about ฿17,600–18,600 in all",
    );
  });
});

describe("what a search adds up to", () => {
  const search = (d: Snapshot, input: object) =>
    JSON.parse(runTool(new Session(d), "search_transactions", input, TODAY).content);

  it("covers every match: no transfers or income, paybacks taken off, bills apart, the rest per day", () => {
    const d = data({
      transactions: [
        ...history(),
        rent("2026-12-14"),
        tx("2026-12-14", 1000),
        tx("2026-12-15", 3000),
        tx("2026-12-15", 500, { type: "income", note: "เพื่อนคืนค่าข้าว" }),
        tx("2026-12-15", 9000, { category: "Transfer" }),
        tx("2026-12-15", 700, { status: "void" }),
        salary("2026-12-15"),
      ],
    });
    d.commitments[0].dueDay = 14;
    const r = search(d, {
      from: "2026-12-14",
      to: "2026-12-20",
      include_void: true,
      limit: 1,
    });
    expect(r).toMatchObject({ total: 7, count: 1 });
    expect(r.adds_up_to).toEqual({
      spent: 11_500,
      regular_bills: 8000,
      spent_besides_bills: 3500,
      besides_bills_by_day: { "2026-12-14": 1000, "2026-12-15": 2500 },
    });
  });

  it("rent that isn't a commitment yet is still a regular bill; a weekly shop isn't", () => {
    const weekly = ["2026-10", "2026-11", "2026-12"].flatMap((m) =>
      ["03", "10", "17"].map((day) => tx(`${m}-${day}`, 1500, { note: "Big C" })),
    );
    const d = data({
      commitments: [],
      transactions: [...history(), ...weekly],
    });
    const usual = search(d, { from: "2026-11-15", to: "2026-11-30" });
    expect(usual.adds_up_to).toMatchObject({
      regular_bills: 8000,
      spent_besides_bills: 1500,
    });
  });

  it("nothing found: no sums", () => {
    expect(search(data(), { text: "ไม่มี" })).toEqual({
      total: 0,
      count: 0,
      transactions: [],
    });
  });
});

describe("routing", () => {
  it.each(["forecast เดือนนี้", "can i afford a trip", "พยากรณ์เดือนหน้า 1", "คาดการณ์ 3 เดือน"])(
    "%s goes to Sonnet",
    (t) => expect(routeMessage(t)).toBe("sonnet"),
  );
  it("a temple visit is still a quick note", () => {
    expect(routeMessage("ไหว้พระ 100")).toBe("haiku");
  });
});
