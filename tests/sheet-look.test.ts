import { describe, expect, it } from "vitest";
import {
  HEADER_FORMULA,
  NARROW,
  hasOldLook,
  lookRepairRequests,
  lookRequests,
} from "@/lib/sheet-look";
import { TAB_NAMES } from "@/lib/sheet-schema";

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

// What went wrong before, on a real sheet: with column A hidden Google saw no table and added rows at the
// top, above the header (and into the frozen rows); a header style that was a cell format, or a rule that
// matched every row, spread to rows added right under the header.
describe.each(TAB_NAMES)("the look of %s", (tab) => {
  const reqs = lookRequests(tab, 7) as R[];

  it("never hides the first column", () => {
    const colA = reqs.filter(
      (r) => r.updateDimensionProperties?.range.startIndex === 0,
    );
    for (const r of colA)
      expect(
        r.updateDimensionProperties.properties.hiddenByUser,
      ).toBeUndefined();
  });

  it("covers the header row with every rule and format, so rows added under it are inside them", () => {
    for (const r of reqs) {
      const range =
        r.repeatCell?.range ?? r.addConditionalFormatRule?.rule.ranges[0];
      if (range) expect(range.startRowIndex).toBe(0);
    }
  });

  it("styles the header only with a rule for row 1 (no cell format that rows under it could copy)", () => {
    expect(formulas(reqs)).toContain(HEADER_FORMULA);
    expect(
      reqs.some((r) => r.repeatCell?.cell.userEnteredFormat.textFormat),
    ).toBe(false);
  });

  it("freezes exactly one row", () => {
    const frozen = reqs.find((r) => r.updateSheetProperties)
      ?.updateSheetProperties.properties.gridProperties.frozenRowCount;
    expect(frozen).toBe(1);
  });
});

describe("Transactions", () => {
  it("makes the ID column narrow instead of hiding it, and still hides app-only columns in the middle", () => {
    const reqs = lookRequests("Transactions", 7) as R[];
    expect(
      reqs.find((r) => r.updateDimensionProperties?.range.startIndex === 0)
        ?.updateDimensionProperties.properties,
    ).toEqual({ pixelSize: NARROW });
    expect(
      reqs.some(
        (r) =>
          r.updateDimensionProperties?.properties.hiddenByUser &&
          r.updateDimensionProperties.range.startIndex > 0,
      ),
    ).toBe(true);
    expect(formulas(reqs)).toContain('=$D1="income"');
  });
});

describe.each(TAB_NAMES)("repairing the look of %s", (tab) => {
  const rule = (f: string) => ({
    booleanRule: { condition: { values: [{ userEnteredValue: f }] } },
  });
  const own = formulas(lookRequests(tab, 7) as R[]);
  const old = own
    .filter((f) => f !== HEADER_FORMULA)
    .map((f) => f.replace("1=", "15="));
  // A colour scale has no formula.
  const rules = [...old.map(rule), rule("=TRUE"), rule("=A1>5"), {}];
  const reqs = lookRepairRequests(tab, 7, rules) as R[];

  it("replaces the app's own rules, highest first, and no others", () => {
    expect(hasOldLook(rules)).toBe(true);
    expect(hasOldLook(own.map(rule))).toBe(false);
    expect(
      reqs.flatMap((r) => r.deleteConditionalFormatRule?.index ?? []),
    ).toEqual([...old, "=TRUE"].map((_, i) => i).reverse());
    expect(formulas(reqs)).toEqual(own);
  });

  it("clears only bold and text colour, and leaves widths, hidden columns and values alone", () => {
    const clear = reqs.find((r) => r.repeatCell?.fields.includes("textFormat"))!
      .repeatCell;
    expect(clear.cell).toEqual({});
    expect(clear.fields.split(",")).toEqual([
      "userEnteredFormat.textFormat.bold",
      "userEnteredFormat.textFormat.foregroundColor",
      "userEnteredFormat.textFormat.foregroundColorStyle",
    ]);
    const kinds = new Set(reqs.flatMap((r) => Object.keys(r)));
    kinds.delete("deleteConditionalFormatRule");
    kinds.delete("addConditionalFormatRule");
    expect([...kinds]).toEqual(["repeatCell"]);
    for (const r of reqs)
      if (r.repeatCell)
        expect(r.repeatCell.fields).toMatch(/textFormat|numberFormat/);
  });
});
