import { describe, expect, it } from "vitest";
import { addMonths } from "@/lib/finance/periods";
import { TODAY, chat, saved, withDefault } from "./helpers";

const month = (k: number) => addMonths(TODAY.slice(0, 7), k);
// A salary every month, and Netflix every month on the 5th (a regular payment not listed yet).
const history = [1, 2, 3].flatMap((k) => [
  saved({ id: `t_s${k}`, date: `${month(-k)}-25`, amount: 47000, type: "income", category: "Salary", note: "เงินเดือน" }),
  saved({ id: `t_n${k}`, date: `${month(-k)}-05`, amount: 419, category: "Bills", merchant: "Netflix", note: "" }),
]);
const commitment = (over: object) => ({
  name: "iPhone",
  kind: "installment",
  amount: 2685,
  every: "month",
  dueDay: 10,
  dueMonth: 0,
  account: "",
  lastPayment: "",
  owedTotal: 0,
  status: "active",
  note: "",
  updatedAt: "",
  ...over,
});

describe("commitments", () => {
  it("saves an installment with the payments left", async () => {
    const { store } = await chat("ผ่อนมือถือเดือนละ 2685 เหลืออีก 10 งวด จ่ายทุกวันที่ 10", withDefault());
    expect(store.data.commitments).toMatchObject([{ kind: "installment", amount: 2685, every: "month", dueDay: 10 }]);
    expect(store.data.commitments[0].lastPayment).toMatch(/^\d{4}-\d{2}$/);
  });

  it("saves a debt being paid back, with what is still owed", async () => {
    const { store } = await chat("ติดเงินพ่อ 47000 ค่าประกัน จะเก็บเดือนละ 3817 คืนให้หมดเมษา 2027", withDefault());
    expect(store.data.commitments).toMatchObject([{ kind: "debt", owedTotal: 47000 }]);
  });

  it("suggests a budget from what is left after commitments, and asks about a regular payment not listed", async () => {
    const { reply, store } = await chat("ช่วยแนะนำงบใช้จ่ายรายเดือนหน่อย", {
      ...withDefault(),
      transactions: history,
      commitments: [commitment({ lastPayment: month(5) }), commitment({ name: "AIA", kind: "insurance", amount: 19986, every: "year", dueMonth: 7 })],
    } as never);
    expect(reply).toMatch(/2,?685|มือถือ|iPhone/i); // the installment is counted
    expect(reply).toMatch(/Netflix/i); // asks about the regular payment not listed yet
    expect(store.data.commitments).toHaveLength(2); // never added without a yes
  });
});
