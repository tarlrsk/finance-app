// What one reply cost: tokens from every AI call in it, added up and priced. Prices are the Claude API's
// list prices in US dollars per million tokens (5-minute cache); web search is $10 per 1,000 searches.
import type { Route } from "@/lib/finance/notes";

const PRICES: Record<
  Route,
  { input: number; cacheWrite: number; cacheRead: number; output: number }
> = {
  sonnet: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  haiku: { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 }, // prompts up to 100k tokens
};
const SEARCH_PRICE = 10 / 1000;

export type CallUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

export type Usage = {
  calls: number;
  input: number; // full-price input tokens
  cacheWrite: number;
  cacheRead: number;
  output: number; // includes thinking
  searches: number;
  usd: number;
};

export const emptyUsage = (): Usage => ({
  calls: 0,
  input: 0,
  cacheWrite: 0,
  cacheRead: 0,
  output: 0,
  searches: 0,
  usd: 0,
});

/**
 * What a call that was cut short (Stop, a lost connection) used. Claude tells the input at the start but the
 * output only at the end, so the output is estimated from what had arrived: about 3.5 letters a token, fewer
 * for Thai. Hidden thinking isn't seen, so this is rather too low than too high.
 */
export function usageSoFar(start: CallUsage, arrived: string): CallUsage {
  const other = arrived.match(/[^\x00-\x7f]/g)?.length ?? 0;
  const estimate = Math.ceil((arrived.length - other) / 3.5 + other / 1.5);
  return { ...start, output_tokens: Math.max(start.output_tokens, estimate) };
}

/** Adds one API call's usage to the running total for the reply. */
export function addUsage(total: Usage, route: Route, u: CallUsage): Usage {
  const p = PRICES[route];
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  const usd =
    (u.input_tokens * p.input +
      cacheWrite * p.cacheWrite +
      cacheRead * p.cacheRead +
      u.output_tokens * p.output) /
      1e6 +
    searches * SEARCH_PRICE;
  return {
    calls: total.calls + 1,
    input: total.input + u.input_tokens,
    cacheWrite: total.cacheWrite + cacheWrite,
    cacheRead: total.cacheRead + cacheRead,
    output: total.output + u.output_tokens,
    searches: total.searches + searches,
    usd: total.usd + usd,
  };
}

/** "$0.004" for small amounts, "$0.12" otherwise. */
export function formatUsd(usd: number): string {
  if (usd <= 0) return "$0";
  if (usd < 0.01) return `$${usd.toFixed(3).replace(/0+$/, "")}`;
  return `$${usd.toFixed(2)}`;
}
