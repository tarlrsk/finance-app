import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/lib/finance/accounts";
import { cardCycles } from "@/lib/finance/card-cycles";
import { TODAY, YESTERDAY, chat, saved, withDefault } from "./helpers";

const account = (over: Partial<AccountRow>): AccountRow => ({
  name: "KTC · Card · 2222",
  type: "card",
  last4: "2222",
  statementDay: 0,
  note: "",
  row: 2,
  ...over,
});
const bank = account({
  name: "SCB · Savings · 1111",
  type: "bank",
  last4: "1111",
  row: 3,
});

describe("credit card cycles", () => {
  it("saves a card's closing day and due day", async () => {
    const { store, reply } = await chat("บัตร KTC ตัดรอบวันที่ 21 จ่ายวันที่ 5", {
      ...withDefault(),
      accounts: [account({}), bank],
    });
    expect(store.data.accounts[0], reply).toMatchObject({
      statementDay: 21,
      dueDay: 5,
      last4: "2222",
    });
  });

  it("records a bill payment so that code sees the bill as paid", async () => {
    // Closed yesterday, with one purchase on the bill.
    const { store, reply } = await chat("จ่ายบัตร KTC 1500 จาก SCB", {
      ...withDefault(),
      accounts: [
        account({ statementDay: Number(YESTERDAY.slice(8)), dueDay: 5 }),
        bank,
      ],
      transactions: [
        saved({ date: YESTERDAY, amount: 1500, account: "KTC · Card · 2222" }),
      ],
    });
    expect(cardCycles(store.data, TODAY)[0].last, reply).toMatchObject({
      paid: 1500,
      left: 0,
    });
  });
});
