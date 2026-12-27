import { formatDollars, type CostKind, type CostRow } from "@/lib/credit";
import { addMonths } from "@/lib/finance/periods";

const LABELS: Record<CostKind, [string, string]> = {
  simple: ["Simple messages", "Haiku"],
  question: ["Questions & advice", "Sonnet"],
  photo: ["Photos", "Sonnet"],
  statement: ["Statements", "Sonnet"],
  summary: ["Chat summaries", "Haiku"],
};

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });

/** What the AI cost was for, everyone together: this month, and last month when it has any. */
export function CostBreakdown({
  costs,
  month,
}: {
  costs: { now: CostRow[]; last: CostRow[] };
  month: string;
}) {
  return (
    <>
      <h2 className="px-1.5 pt-1 text-[13px] font-semibold tracking-wide text-subtle uppercase">
        What the AI cost was for
      </h2>
      <Month name={monthName(month)} rows={costs.now} />
      {costs.last.length > 0 && (
        <Month name={monthName(addMonths(month, -1))} rows={costs.last} />
      )}
      <p className="px-1.5 text-xs leading-relaxed text-subtle">
        Everyone together, counted since this list was added. Notes on a saved
        rule are free and not counted. A long statement counts once per part.
      </p>
    </>
  );
}

function Month({ name, rows }: { name: string; rows: CostRow[] }) {
  const total = rows.reduce((n, r) => n + r.usd, 0);
  return (
    <section
      aria-label={name}
      className="overflow-hidden rounded-[20px] border border-border bg-surface"
    >
      <div className="flex justify-between px-4 py-3 font-semibold">
        <span>{name}</span>
        <span className="tabular-nums">{formatDollars(total)}</span>
      </div>
      {rows.length === 0 && (
        <p className="border-t border-border px-4 py-3 text-sm text-subtle">
          Nothing counted yet.
        </p>
      )}
      {rows.map((r) => {
        const [label, model] = LABELS[r.kind];
        const share = total > 0 ? (r.usd / total) * 100 : 0;
        return (
          <div key={r.kind} className="border-t border-border px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                {label} <span className="text-xs text-subtle">{model}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">
                {formatDollars(r.usd)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-3">
              <div
                aria-hidden
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${Math.max(share, 1)}%` }}
                />
              </div>
              <span className="w-36 shrink-0 text-right text-xs text-subtle tabular-nums">
                {r.replies} {r.replies === 1 ? "reply" : "replies"} ·{" "}
                {formatDollars(r.usd / r.replies)} each
              </span>
            </div>
          </div>
        );
      })}
    </section>
  );
}
