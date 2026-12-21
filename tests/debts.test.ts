import { describe, expect, it } from "vitest";
import {
  planDebts,
  debtsOf,
  describeDebts,
  type Debt,
} from "@/lib/finance/debts";
import { emptySnapshot } from "@/lib/finance/model";
import type { Commitment } from "@/lib/finance/commitments";

const today = "2026-12-21";
const c = (x: Partial<Commitment>): Commitment => ({
  name: "x",
  kind: "debt",
  amount: 0,
  every: "month",
  dueDay: 5,
  dueMonth: 0,
  account: "",
  lastPayment: "",
  owedTotal: 0,
  status: "active",
  note: "",
  updatedAt: "",
  ...x,
});
const d = (
  name: string,
  owed: number,
  rate: number | undefined,
  payment: number,
  type: Debt["type"] = "reducing",
): Debt => ({
  name,
  owed,
  rate,
  payment,
  type,
});

describe("debts", () => {
  it("pays a 0% debt off in owed / payment months", () => {
    const p = planDebts([d("A", 10_000, 0, 1_000)], today, 0, false);
    expect(p.months).toBe(10);
    expect(p.debtFree).toBe("2027-09");
    expect(p.interest).toBe(0);
  });

  it("adds interest every month on what is owed", () => {
    const p = planDebts([d("Card", 12_000, 12, 1_000)], today, 0, false);
    expect(p.months).toBe(13);
    expect(p.interest).toBeGreaterThan(600);
    expect(p.interest).toBeLessThan(900);
  });

  it("puts extra money on the highest rate first and saves interest", () => {
    const debts = [d("Low", 20_000, 5, 1_000), d("High", 20_000, 20, 1_000)];
    const now = planDebts(debts, today, 0, false);
    const plan = planDebts(debts, today, 2_000, true);
    expect(plan.debts[0].name).toBe("High");
    expect(plan.months!).toBeLessThan(now.months!);
    expect(plan.interest).toBeLessThan(now.interest);
  });

  it("never puts extra money into a flat-rate hire purchase, and adds no interest to it", () => {
    const car = d("Car", 120_000, 2.79, 10_000, "flat");
    const alone = planDebts([car], today, 5_000, true);
    expect(alone.months).toBe(12); // on schedule, extra unused
    expect(alone.interest).toBe(0); // its interest is inside the installments
    const plan = planDebts(
      [car, d("Card", 30_000, 16, 2_000)],
      today,
      3_000,
      true,
    );
    expect(plan.debts.map((x) => x.name)).toEqual(["Card", "Car"]);
  });

  it("flags a payment that doesn't cover the interest", () => {
    const p = planDebts([d("Card", 100_000, 24, 1_500)], today, 0, false);
    expect(p.debts[0].stuck).toBe(true);
    expect(p.debtFree).toBeNull();
  });

  it("takes debts and installments from Commitments, with how each is charged", () => {
    const data = emptySnapshot();
    data.commitments = [
      c({ name: "Card", owedTotal: 45_000, amount: 3_000, interestRate: 16 }),
      c({
        name: "iPhone",
        kind: "installment",
        amount: 1_500,
        lastPayment: "2027-07",
        interestRate: 0,
      }),
      c({
        name: "Car",
        kind: "installment",
        amount: 9_800,
        lastPayment: "2028-12",
        interestRate: 2.79,
        interestType: "flat",
        owedTotal: 1,
      }),
      c({ name: "Netflix", kind: "subscription", amount: 419 }),
      c({ name: "Old loan", owedTotal: 5_000, amount: 500, status: "ended" }),
    ];
    const debts = debtsOf(data, today);
    expect(debts.map((x) => [x.name, x.type])).toEqual([
      ["Card", "reducing"],
      ["iPhone", "none"],
      ["Car", "flat"],
    ]);
    expect(debts[1].owed).toBe(1_500 * 7);
    expect(debts[2].owed).toBe(9_800 * 24); // installments left, not the owed cell
    const text = describeDebts(data, today);
    expect(text).toContain("Card: owed ฿45,000, 16% a year on what is owed");
    expect(text).toContain("flat rate 2.79%");
    expect(text).toContain("payoff discount");
  });

  it("says when a rate is not known", () => {
    const data = emptySnapshot();
    data.commitments = [c({ name: "Dad", owedTotal: 20_000, amount: 2_000 })];
    expect(describeDebts(data, today)).toContain("rate not known");
  });
});
