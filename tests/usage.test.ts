import { describe, expect, it } from "vitest";
import { addUsage, emptyUsage, formatUsd } from "@/lib/finance/usage";

describe("usage", () => {
  it("prices each kind of token for the model that ran", () => {
    const u = addUsage(emptyUsage(), "sonnet", {
      input_tokens: 1_000_000,
      output_tokens: 100_000,
      cache_creation_input_tokens: 1_000_000,
      cache_read_input_tokens: 1_000_000,
    });
    expect(u.usd).toBeCloseTo(2 + 1 + 2.5 + 0.1);
    expect(
      addUsage(emptyUsage(), "haiku", {
        input_tokens: 1_000_000,
        output_tokens: 0,
      }).usd,
    ).toBeCloseTo(0.1);
  });

  it("adds up the calls of one reply, web searches included", () => {
    let u = addUsage(emptyUsage(), "sonnet", {
      input_tokens: 1000,
      output_tokens: 100,
      server_tool_use: { web_search_requests: 2 },
    });
    u = addUsage(u, "sonnet", {
      input_tokens: 500,
      output_tokens: 50,
      cache_read_input_tokens: null,
    });
    expect(u).toMatchObject({
      calls: 2,
      input: 1500,
      output: 150,
      searches: 2,
    });
    expect(u.usd).toBeCloseTo((1500 * 2 + 150 * 10) / 1e6 + 0.02);
  });

  it("shows small amounts with enough digits", () => {
    expect(formatUsd(0.0042)).toBe("$0.004");
    expect(formatUsd(0.1234)).toBe("$0.12");
    expect(formatUsd(0)).toBe("$0");
  });
});
