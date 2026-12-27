// One line per tool call for the step list under a reply ("✓ Recorded ข้าว ฿60"), written by code from the
// tool's real input and result, so it never claims more than was done.
import type { ToolResult } from "@/lib/finance/tools";

export type Step =
  | { kind: "thinking"; text: string }
  | { kind: "tool"; text: string; ok: boolean };

const baht = (n: unknown) =>
  `฿${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const cut = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const MONTHS =
  "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1] ?? "";
/** "1–31 Jan", "28 Dec – 3 Jan" */
function dates(from: string, to: string): string {
  const day = (d: string) => String(Number(d.slice(8, 10)));
  const [a, b] = [monthName(from), monthName(to)];
  if (from === to) return `${day(from)} ${a}`;
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${day(from)}–${day(to)} ${b}`
    : `${day(from)} ${a} – ${day(to)} ${b}`;
}

/** The first sentence of an error: tool errors are written for the AI, the first sentence says what happened. */
function reason(content: string): string {
  const first = content.split(/(?<=[.!?])\s/)[0].replace(/\.$/, "");
  return cut(first, 80);
}

export function describeStep(
  name: string,
  rawInput: unknown,
  result: ToolResult,
): Step {
  const i = (rawInput ?? {}) as Record<string, unknown>;
  let r: Record<string, unknown> = {};
  try {
    r = JSON.parse(result.content) as Record<string, unknown>;
  } catch {
    // errors are plain text
  }
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (result.isError) {
    if (name === "delete_rows" && result.content.startsWith("Not deleted yet"))
      return {
        kind: "tool",
        text: "Waiting for your yes before deleting",
        ok: true,
      };
    return {
      kind: "tool",
      text: `${LABELS[name] ?? name}: tried another way (${reason(result.content)})`,
      ok: false,
    };
  }
  const text = ((): string => {
    switch (name) {
      case "add_transaction":
        return `Recorded ${str(i.merchant) || str(i.note) || str(r.category)} ${baht(r.amount)} (${str(r.category)}, ${str(r.account)})`;
      case "update_transaction":
        return r.status === "void"
          ? `Cancelled ${str(r.id)}`
          : `Updated ${str(r.id)}: ${baht(r.amount)} ${str(r.category)}`;
      case "search_transactions":
        return `Searched your sheet${str(i.text) ? ` for “${str(i.text)}”` : ""}: ${Number(r.total ?? r.count)} found`;
      case "work_list":
        if (r.started)
          return `Going through “${str(i.title)}”: ${Number(r.total)} items`;
        if (r.finished) return `Finished “${str(r.title)}”`;
        if (r.stopped) return `Stopped “${str(r.title)}” (${str(r.progress)})`;
        return i.action === "skip"
          ? `Left for later: ${str(r.progress)}`
          : `Done: ${str(r.progress)}`;
      case "for_now":
        return r.removed
          ? `No longer: “${str(i.text)}”`
          : `For now: “${str(i.text)}”`;
      case "read_calendar":
        return `Checked your calendar ${dates(str(r.from), str(r.to))}: ${Number(r.count)} event${Number(r.count) === 1 ? "" : "s"}`;
      case "forecast_month":
        return r.total_low === undefined
          ? `Looked ahead at ${monthName(str(r.month))}: no full month of data yet`
          : `Worked out ${monthName(str(r.month))}: about ${baht(r.total_low)}${r.total_high === r.total_low ? "" : `–${baht(r.total_high).slice(1)}`} in all`;
      case "plan_debts":
        return `Worked out a debt plan${Number(i.extra_per_month) > 0 ? ` with ${baht(i.extra_per_month)} extra a month` : ""}: debt-free ${str((r.plan as { debt_free?: string })?.debt_free)}`;
      case "read_month_totals":
        return `Added up ${str(i.month)}: spent ${baht(r.spent)}, income ${baht(r.income)}`;
      case "import_statement": {
        const review = Array.isArray(r.review) ? r.review.length : 0;
        const decide = Array.isArray(r.toDecide) ? r.toDecide.length : 0;
        return (
          `Read statement ${str(r.account)}: ${Number(r.added)} added, ${Number(r.skipped)} already in sheet` +
          (review ? `, ${review} to review` : "") +
          (decide ? `, ${decide} possible duplicates` : "")
        );
      }
      case "decide_matches":
        return `Compared ${Number(r.decided)} possible duplicate${Number(r.decided) === 1 ? "" : "s"} with your notes`;
      case "resolve_review":
        return r.skipped
          ? "Skipped a review item"
          : r.linked
            ? "Matched a review item to a saved one"
            : "Recorded a review item";
      case "save_rule":
        return `Saved rule “${str(i.pattern)}” → ${str(i.category)}`;
      case "save_memory":
        return `Remembered ${str(i.key)}`;
      case "set_budget":
        return Number(r.amount) > 0
          ? `Set budget ${str(r.category)} ${baht(r.amount)}/month`
          : `Removed budget ${str(r.category)}`;
      case "show_chart":
        return `Made a ${str(i.kind) === "budget" ? "budget card" : `${str(i.kind)} chart`}`;
      case "record_shared":
        return i.direction === "they_owe"
          ? `Noted ${str(i.person)} owes you ${baht(i.amount)}`
          : `Noted you owe ${str(i.person)} ${baht(i.amount)}`;
      case "settle_shared":
        return r.settled
          ? "Settled up"
          : `Part paid back, ${baht(r.stillOwed)} still owed`;
      case "save_account":
        return `${r.created ? "Added" : "Updated"} account ${str(r.name)}`;
      case "save_commitment":
        return `${r.created ? "Added" : "Updated"} ${str(r.name)} in commitments (${baht(r.monthly_total_now)}/month in all)`;
      case "delete_rows":
        return `Deleted ${Array.isArray(r.deleted) ? r.deleted.join("; ") : ""}`;
      case "save_person":
        return str(r.done)
          .replace(/^added/, "Remembered")
          .replace(/^./, (c) => c.toUpperCase());
      case "read_reviews":
        return `Read your To review list: ${Number(r.total)} item${Number(r.total) === 1 ? "" : "s"}`;
      case "look_into":
        return `Looked into ${str(i.id)}: ${Object.keys((r.clues as object) ?? {}).length ? "found clues in your sheet" : "no similar records"}`;
      case "rename_merchant":
      case "edit_category":
      case "switch_rule":
      case "rename_account":
      case "close_account":
        return str(r.done).replace(/^./, (c) => c.toUpperCase());
      default:
        return LABELS[name] ?? name;
    }
  })();
  return { kind: "tool", text: cut(text), ok: true };
}

export const webStep = (query: string): Step => ({
  kind: "tool",
  text: cut(`Searched the web${query ? ` for “${query}”` : ""}`),
  ok: true,
});

const LABELS: Record<string, string> = {
  add_transaction: "Record",
  update_transaction: "Update",
  search_transactions: "Search",
  read_month_totals: "Add up",
  read_calendar: "Calendar",
  forecast_month: "Forecast",
  plan_debts: "Debt plan",
  import_statement: "Read statement",
  decide_matches: "Compare duplicates",
  resolve_review: "Review item",
  save_rule: "Save rule",
  save_memory: "Remember",
  set_budget: "Set budget",
  show_chart: "Chart",
  record_shared: "Shared money",
  settle_shared: "Settle up",
  save_account: "Save account",
  save_person: "People",
  save_commitment: "Commitments",
  read_reviews: "Read To review",
  look_into: "Look into",
  rename_merchant: "Rename",
  edit_category: "Categories",
  switch_rule: "Rule",
  rename_account: "Rename account",
  close_account: "Account",
  delete_rows: "Delete",
};
