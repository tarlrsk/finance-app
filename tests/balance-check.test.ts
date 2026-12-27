import { describe, expect, it } from "vitest";
import { checkRows, provenLines } from "@/lib/finance/balance-check";
import { emptySnapshot } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { parseRows } from "@/lib/finance/statement-rows";
import { runTool } from "@/lib/finance/tools";
import { splitStatement } from "@/lib/statement-parts";

const BANK = `--- page 1 ---
TEST BANK Statement of account No. xxx-x-x1234-x   Period 01/11/2026 - 30/11/2026
Date       Description              Withdrawal   Deposit     Balance
01/11/26   Balance brought forward                           1,000.00
03/11/26   7-ELEVEN                 60.00                    940.00
05/11/26   GRAB                     140.00                   800.00
06/11/26   COFFEE                   50.00                    750.00
25/11/26   SALARY                                30,000.00   30,750.00
Total      withdrawal 250.00  deposit 30,000.00  balance 30,750.00`;

const brief = (text: string) =>
  provenLines(text).map((p) => [
    p.line,
    p.type === "income" ? p.amount : -p.amount,
  ]);
const BANK_LINES = [
  [5, -60],
  [6, -140],
  [7, -50],
  [8, 30000],
];

describe("lines the balances prove", () => {
  it("finds every transaction, not the header, the opening balance or the totals", () => {
    expect(brief(BANK)).toEqual(BANK_LINES);
  });

  it("goes on over a page break with its own header and carried-forward balance", () => {
    const l = BANK.split("\n");
    const pages = [
      ...l.slice(0, 6),
      "--- page 2 ---",
      l[2],
      "06/11/26   Balance brought forward   800.00",
      ...l.slice(6),
    ];
    const p = provenLines(pages.join("\n"));
    expect(p.map((x) => x.amount)).toEqual([60, 140, 50, 30000]);
    expect(new Set(p.map((x) => x.run)).size).toBe(1);
  });

  it("reads a statement printed newest first", () => {
    const l = BANK.split("\n");
    const text = [...l.slice(0, 3), ...l.slice(3, 8).reverse()].join("\n");
    expect(brief(text)).toEqual([
      [4, 30000],
      [5, -50],
      [6, -140],
      [7, -60],
    ]);
  });

  it("reads a day's date printed once, Thai dates, and an overdrawn balance", () => {
    expect(
      brief(`1 พ.ย. 69 ยอดยกมา 100.00
3 พ.ย. 69 กาแฟ 60.00 40.00
          ข้าว 140.00 -100.00
5 พ.ย. 69 รับโอน 500.00 400.00
          รวม 200.00 600.00`),
    ).toEqual([
      [2, -60],
      [3, -140],
      [4, 500],
    ]);
  });

  it("covers the first line when no opening balance is printed above it", () => {
    const l = BANK.split("\n");
    const p = provenLines([...l.slice(0, 3), ...l.slice(4)].join("\n"));
    expect(p.map((x) => [x.line, x.amount, x.type])).toEqual([
      [4, 60, null],
      [5, 140, "expense"],
      [6, 50, "expense"],
      [7, 30000, "income"],
    ]);
  });

  it("proves nothing on a card statement, also with foreign prices", () => {
    expect(
      provenLines(`14/11/26 16/11/26 TMN* BANGKOK 142.25
15/11/26 15/11/26 GRAB 189.00
16/11/26 17/11/26 APPLE USD 10.00 352.10
17/11/26 18/11/26 STEAM USD 5.00 176.05`),
    ).toEqual([]);
  });
});

const rows = (r: string, text = BANK) => {
  const { lines, errors } = parseRows(r, text);
  expect(errors).toEqual([]);
  return lines;
};
const ROWS = [
  "5|2026-11-03|60|expense|Food||7-Eleven||",
  "6|2026-11-05|140|expense|Transport||Grab||",
  "7|2026-11-06|50|expense|Food||Coffee||",
  "8|2026-11-25|30000|income|Income||||",
];
const problems = (r: string[], text = BANK) =>
  checkRows(provenLines(text), rows(r.join("\n"), text)).problems.map((p) => [
    p.line,
    p.problem,
  ]);

describe("comparing the AI's rows", () => {
  it("accepts a complete reading", () => expect(problems(ROWS)).toEqual([]));
  it.each([0, 1, 2, 3])("notices when row %i is skipped", (i) =>
    expect(problems(ROWS.filter((_, j) => j !== i))).toEqual([
      [i + 5, "missing"],
    ]),
  );
  it("notices money in read as money out, and the balance read as the amount", () => {
    expect(
      problems([...ROWS.slice(0, 3), ROWS[3].replace("income", "expense")]),
    ).toEqual([[8, "wrong"]]);
    expect(
      problems([ROWS[0].replace("|60|", "|940|"), ...ROWS.slice(1)]),
    ).toEqual([[5, "wrong"]]);
  });
  it("notices one of two equal payments missing, also under a two-line row", () => {
    const text = BANK.replace(
      "GRAB                     140.00                   800.00",
      "7-ELEVEN 60.00 880.00",
    )
      .replace("750.00\n", "830.00\n")
      .replace("30,750.00\nT", "30,830.00\nT");
    expect(brief(text)).toHaveLength(4);
    const two = ROWS.with(1, "6|2026-11-05|60|expense|Food||||");
    expect(problems(two, text)).toEqual([]);
    expect(
      problems([two[0].replace("5|", "5-6|"), two[2], two[3]], text),
    ).toEqual([[6, "missing"]]);
  });
  it("sets another account's lines apart", () => {
    const text = `${BANK}
Account No. xxx-x-x5678-x
01/11/26   Balance brought forward   77,000.00
04/11/26   RENT   9,000.00   68,000.00
09/11/26   GYM   1,400.00   66,600.00`;
    const r = checkRows(provenLines(text), rows(ROWS.join("\n"), text));
    expect(r.problems).toEqual([]);
    expect(r.otherLines.map((p) => p.amount)).toEqual([9000, 1400]);
  });
});

describe("a long statement sent in parts", () => {
  // 360 lines over pages, with the reference on a line of its own under some of them.
  let balance = 5_000_000;
  const body: string[] = [];
  for (let i = 0; i < 360; i++) {
    if (i % 40 === 0)
      body.push(
        `--- page ${i / 40 + 1} ---`,
        "TEST BANK Account No. xxx-x-x1234-x",
        "Date Time Description Withdrawal Deposit Balance",
        ...(i ? [] : [`01-11-26 ยอดยกมา ${(balance / 100).toFixed(2)}`]),
      );
    const amount = ((i * 7919) % 90_000) + 100;
    const income = i % 9 === 4;
    balance += income ? amount : -amount;
    const day = String(1 + Math.floor(i / 13)).padStart(2, "0");
    const money = (n: number) =>
      (n / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
    body.push(
      `${day}-11-26  08:${String(i % 60).padStart(2, "0")}  ชำระเงิน X${1000 + i}  ${money(amount)}   ${money(balance)}`,
      ...(i % 5 ? [] : ["                 นางสาว กีตาร์ ใจดี"]),
    );
  }
  const parts = splitStatement({
    fileName: "nov.pdf",
    fileHash: "a".repeat(64),
    pageCount: 9,
    text: body.join("\n"),
  });

  it("covers every line of every part, and notices any one of them missing", () => {
    expect(parts.length).toBeGreaterThan(2);
    let lines = 0;
    for (const { text } of parts) {
      const proven = provenLines(text);
      lines += proven.length;
      const all = proven.map((p) => ({
        at: [p.line],
        amount: p.amount,
        type: p.type ?? ("expense" as const),
      }));
      expect(checkRows(proven, all)).toEqual({ problems: [], otherLines: [] });
      for (let i = 0; i < all.length; i++)
        expect(
          checkRows(proven, all.toSpliced(i, 1)).problems.map((p) => p.line),
        ).toEqual([all[i].at[0]]);
    }
    expect(lines).toBe(360);
  });
});

describe("importing", () => {
  const start = (text = BANK) => {
    const s = new Session({
      ...emptySnapshot(),
      accounts: [
        {
          name: "Test",
          type: "bank",
          last4: "1234",
          statementDay: 0,
          note: "",
        },
      ],
    });
    s.statement = { fileName: "nov.pdf", fileHash: "a".repeat(64), text };
    const send = (r: string[]) =>
      runTool(
        s,
        "import_statement",
        { account: "Test", rows: r.join("\n"), lines: [] },
        "2026-12-27",
      );
    return { s, send };
  };

  it("saves nothing while a line is missing, then everything once it is there", () => {
    const { s, send } = start();
    const first = send(ROWS.toSpliced(1, 1));
    expect(first.isError).toBe(true);
    expect(first.content).toMatch(/line 6: 140\.00 expense \(missing\)/);
    expect(s.ops).toEqual([]);
    expect(send(ROWS).isError).toBeFalsy();
    expect(s.imports).toHaveLength(1);
    expect(s.notes.join()).toMatch(/balance check ✓ \(4 lines add up\)/);
  });

  it("asks only once: still missing the second time, it imports and warns the user", () => {
    const { s, send } = start();
    send(ROWS.toSpliced(1, 1));
    const second = send(ROWS.toSpliced(1, 1));
    expect(second.isError).toBeFalsy();
    expect(second.content).toMatch(/balance_problem/);
    expect(s.notes.join()).toMatch(
      /⚠ Test: 1 line may be missing or wrong: −฿140 GRAB/,
    );
  });

  it("says when there is no balance to check", () => {
    const { s, send } = start(BANK.replace(/ {2,}[\d,]+\.\d{2}$/gm, ""));
    expect(send(ROWS).isError).toBeFalsy();
    expect(s.notes.join()).toMatch(/no running balance/);
  });
});
