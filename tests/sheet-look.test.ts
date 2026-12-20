import { describe, expect, it } from "vitest";
import {
  HEADER_FORMULA,
  lookFixRequests,
  lookRequests,
} from "@/lib/sheet-look";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const formulas = (reqs: R[]) =>
  reqs.flatMap((r) =>
    r.addConditionalFormatRule
      ? [
          r.addConditionalFormatRule.rule.booleanRule.condition.values[0]
            .userEnteredValue,
        ]
      : [],
  );
const rule = (f: string) => ({
  booleanRule: { condition: { values: [{ userEnteredValue: f }] } },
});

describe("sheet look", () => {
  it("covers the header row with every rule and format, so rows inserted under it are inside them", () => {
    const reqs = lookRequests("Transactions", 7) as R[];
    expect(formulas(reqs)).toContain(HEADER_FORMULA);
    expect(formulas(reqs)).toContain('=$D1="income"');
    for (const r of reqs) {
      const range =
        r.repeatCell?.range ?? r.addConditionalFormatRule?.rule.ranges[0];
      if (range) expect(range.startRowIndex).toBe(0);
    }
    // No bold cell format on the header: the rule makes it bold, so copied rows aren't.
    expect(
      reqs.some((r) => r.repeatCell?.cell.userEnteredFormat.textFormat),
    ).toBe(false);
  });

  it("repairs a tab styled by the first version once: its rules replaced, bold taken off the rows", () => {
    // What the first version wrote: the same colour rules with row-2 formulas, and "=TRUE" for the header.
    const v1 = formulas(lookRequests("Transactions", 7) as R[])
      .filter((f) => f !== HEADER_FORMULA)
      .map((f) => f.replace("1=", "2="));
    const old = [...v1.reverse().map(rule), rule("=TRUE"), rule("=A1>5")];
    const fix = lookFixRequests("Transactions", 7, old) as R[];
    const deleted = fix
      .filter((r) => r.deleteConditionalFormatRule)
      .map((r) => r.deleteConditionalFormatRule.index);
    expect(deleted).toEqual([4, 3, 2, 1, 0]); // ours only, highest first; the user's own rule (5) stays
    expect(
      fix.some(
        (r) => r.repeatCell?.cell.userEnteredFormat.textFormat?.bold === false,
      ),
    ).toBe(true);
    expect(formulas(fix)).toContain(HEADER_FORMULA);
    // Repaired: nothing more to do.
    expect(
      lookFixRequests("Transactions", 7, [
        rule(HEADER_FORMULA),
        rule('=$D1="income"'),
      ]),
    ).toEqual([]);
  });
});
