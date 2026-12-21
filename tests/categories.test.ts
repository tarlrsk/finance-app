import { describe, expect, it } from "vitest";
import { Categories, DEFAULT_CATEGORIES } from "@/lib/finance/categories";
import { emptySnapshot } from "@/lib/finance/model";
import { Session } from "@/lib/finance/session";
import { buildTools, runTool } from "@/lib/finance/tools";

const row = (
  category: string,
  subcategory = "",
  kind: "expense" | "income" | "transfer" = "expense",
) => ({
  category,
  subcategory,
  kind,
  note: "",
});

describe("categories from the user's tab", () => {
  it("uses the defaults when the tab is empty, and always has Transfer", () => {
    const c = new Categories([]);
    expect(c.names).toContain("Family & partner");
    expect(c.subcategories("Food")).toContain("Delivery");
    expect(new Categories([row("Food")]).names).toEqual(["Food", "Transfer"]);
  });

  it("matches names loosely but returns them as written in the tab", () => {
    const c = new Categories([row("Personal care", "Skincare")]);
    expect(c.find(" personal  CARE ")).toBe("Personal care");
    expect(c.findSub("Personal care", "skincare")).toBe("Skincare");
    expect(c.findSub("Personal care", "")).toBe("");
    expect(c.findSub("Personal care", "Haircut")).toBeUndefined();
  });

  it("keeps money in and money out apart", () => {
    const c = new Categories(DEFAULT_CATEGORIES);
    expect(c.fits("expense", "Food")).toBe(true);
    expect(c.fits("income", "Food")).toBe(false);
    expect(c.fits("income", "Salary")).toBe(true);
    expect(c.fits("expense", "Salary")).toBe(false);
    expect(c.fits("income", "Transfer")).toBe(true);
  });

  it("the category is plain text checked by code, so the tools don't change with the list", () => {
    const add = buildTools().find((t) => t.name === "add_transaction")!;
    const props = add.input_schema.properties as Record<
      string,
      { enum?: string[] }
    >;
    expect(props.category.enum).toBeUndefined();
  });

  it("rejects categories and subcategories that aren't in the list", () => {
    const s = new Session({
      ...emptySnapshot(),
      categories: [row("Food", "Delivery"), row("Salary", "", "income")],
    });
    const add = {
      date: "2026-12-19",
      amount: 60,
      type: "expense",
      merchant: "",
      note: "",
      account: "Cash",
      allow_duplicate: null,
    };
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, category: "Snacks", subcategory: "" },
        "2026-12-19",
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, category: "Food", subcategory: "Vet" },
        "2026-12-19",
      ).isError,
    ).toBe(true);
    expect(
      runTool(
        s,
        "add_transaction",
        { ...add, category: "Salary", subcategory: "" },
        "2026-12-19",
      ).isError,
    ).toBe(true);
    const ok = runTool(
      s,
      "add_transaction",
      { ...add, category: "food", subcategory: "delivery" },
      "2026-12-19",
    );
    expect(ok.isError).toBe(false);
    expect(s.data.transactions[0]).toMatchObject({
      category: "Food",
      subcategory: "Delivery",
    });
  });

  it("changing the category clears a subcategory that belonged to the old one", () => {
    const s = new Session({
      ...emptySnapshot(),
      categories: [row("Food", "Delivery"), row("Shopping", "Online")],
    });
    const t = s.addTransaction({
      date: "2026-12-19",
      amount: 60,
      type: "expense",
      category: "Food",
      subcategory: "Delivery",
      merchant: "",
      note: "",
      account: "Cash",
    });
    const none = {
      date: null,
      amount: null,
      type: null,
      subcategory: null,
      merchant: null,
      note: null,
      account: null,
      status: null,
    };
    expect(
      runTool(
        s,
        "update_transaction",
        { ...none, id: t.id, category: "Shopping" },
        "2026-12-19",
      ).isError,
    ).toBe(false);
    expect(s.data.transactions[0]).toMatchObject({
      category: "Shopping",
      subcategory: "",
    });
  });
});
