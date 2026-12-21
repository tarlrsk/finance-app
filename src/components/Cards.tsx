"use client";

// Budget cards and charts under a reply. The numbers come from the server (computed from the sheet);
// every bar has its amount written next to it, so nothing depends on color alone.
import { useState } from "react";
import {
  CardMaker,
  baht,
  type BudgetLine,
  type Card,
} from "@/lib/finance/cards";

type Range = { month: string; from: string; to: string };

/** "December 2026", or "Dec 2026 · 25 Nov – 24 Dec" when months follow payday. */
export function rangeLabel(r: Range): string {
  const [y, m] = r.month.split("-").map(Number);
  const calendar =
    r.from === `${r.month}-01` &&
    r.to.slice(0, 7) === r.month &&
    new Date(y, m, 0).getDate() === Number(r.to.slice(8));
  const name = new Date(y, m - 1, 1).toLocaleDateString("en-GB", {
    month: calendar ? "long" : "short",
    year: "numeric",
  });
  if (calendar) return name;
  const day = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  return `${name} · ${day(r.from)} – ${day(r.to)}`;
}

export const shortMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short" });
};

function Frame({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 text-sm">
      <header>
        <div className="font-medium">{title}</div>
        {sub && <div className="text-xs text-subtle">{sub}</div>}
      </header>
      {children}
    </section>
  );
}

/** A thin horizontal bar on a track; `share` is 0..1 of the track. */
export function Bar({ share, color }: { share: number; color: string }) {
  const pct = Math.max(0, Math.min(1, share)) * 100;
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-muted">
      {pct > 0 && (
        <div
          className={`h-full rounded ${color}`}
          style={{ width: `max(${pct}%, 4px)` }}
        />
      )}
    </div>
  );
}

export function ChatCard({ card }: { card: Card }) {
  switch (card.kind) {
    case "budget":
      return <BudgetCard card={card} />;
    case "categories":
      return <CategoriesCard card={card} />;
    case "trend":
      return <TrendCard card={card} />;
    case "compare":
      return <CompareCard card={card} />;
  }
}

export function BudgetRow({
  line,
  daysLeft,
  bold,
}: {
  line: BudgetLine;
  daysLeft: number;
  bold?: boolean;
}) {
  const share = line.budget > 0 ? line.spent / line.budget : 0;
  const over = line.spent > line.budget;
  const near = !over && share >= 0.9;
  const left = line.budget - line.spent;
  const perDay = CardMaker.perDay(line, daysLeft);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className={bold ? "font-medium" : ""}>
          {line.category === "Total" ? "All spending" : line.category}
        </span>
        <span className="tabular-nums">
          ฿{baht(line.spent)}{" "}
          <span className="text-subtle">/ ฿{baht(line.budget)}</span>
        </span>
      </div>
      <Bar
        share={share}
        color={
          over
            ? "bg-status-critical"
            : near
              ? "bg-status-warning"
              : "bg-series-1"
        }
      />
      <div className="text-xs text-subtle">
        {over ? (
          <span>
            <span aria-hidden>⚠️ </span>Over by ฿{baht(-left)}
          </span>
        ) : (
          <span>
            {near && <span aria-hidden>⚠️ </span>}฿{baht(left)} left
            {daysLeft > 0
              ? ` · ฿${baht(perDay)}/day for ${daysLeft} day${daysLeft > 1 ? "s" : ""}`
              : ""}
          </span>
        )}
      </div>
    </div>
  );
}

function BudgetCard({ card }: { card: Extract<Card, { kind: "budget" }> }) {
  return (
    <Frame
      title="Budget"
      sub={`${rangeLabel(card)}${card.daysLeft > 0 ? ` · ${card.daysLeft} days left` : ""}`}
    >
      {card.total && (
        <BudgetRow line={card.total} daysLeft={card.daysLeft} bold />
      )}
      {card.total && card.lines.length > 0 && <hr className="border-border" />}
      {card.lines.map((l) => (
        <BudgetRow key={l.category} line={l} daysLeft={card.daysLeft} />
      ))}
      {!card.total && (
        <div className="text-xs text-subtle">
          All spending this month: ฿{baht(card.spent)}
        </div>
      )}
    </Frame>
  );
}

function CategoriesCard({
  card,
}: {
  card: Extract<Card, { kind: "categories" }>;
}) {
  const max = Math.max(...card.lines.map((l) => l.amount), 1);
  return (
    <Frame title={`Spending · ฿${baht(card.spent)}`} sub={rangeLabel(card)}>
      {card.lines.length === 0 && (
        <div className="text-subtle">No spending recorded.</div>
      )}
      {card.lines.map((l) => (
        <div key={l.category} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate">{l.category}</span>
            <span className="shrink-0 tabular-nums">
              ฿{baht(l.amount)}
              <span className="ml-1.5 text-xs text-subtle">
                {card.spent > 0 ? Math.round((l.amount / card.spent) * 100) : 0}
                %
              </span>
            </span>
          </div>
          <Bar share={l.amount / max} color="bg-series-1" />
        </div>
      ))}
    </Frame>
  );
}

function TrendCard({ card }: { card: Extract<Card, { kind: "trend" }> }) {
  const [picked, setPicked] = useState(card.points.length - 1);
  const [table, setTable] = useState(false);
  const max = Math.max(...card.points.map((p) => p.amount), 1);
  const p = card.points[picked];
  return (
    <Frame
      title={
        card.category ? `${card.category} per month` : "Spending per month"
      }
      sub={`${rangeLabel(p)}: ฿${baht(p.amount)}`}
    >
      <div className="flex h-32 items-end gap-1.5" role="list">
        {card.points.map((pt, i) => (
          <button
            key={pt.month}
            role="listitem"
            className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
            onClick={() => setPicked(i)}
            onMouseEnter={() => setPicked(i)}
            aria-label={`${rangeLabel(pt)}: ฿${baht(pt.amount)}`}
            title={`${rangeLabel(pt)}: ฿${baht(pt.amount)}`}
          >
            <div
              className={`w-full max-w-10 rounded-t ${i === picked ? "bg-series-1" : "bg-series-1 opacity-45 group-hover:opacity-70"}`}
              style={{
                height:
                  pt.amount > 0 ? `max(${(pt.amount / max) * 100}%, 4px)` : "0",
              }}
            />
          </button>
        ))}
      </div>
      <div className="-mt-2 flex gap-1.5 border-t border-border pt-1 text-xs text-subtle">
        {card.points.map((pt, i) => (
          <span
            key={pt.month}
            className={`flex-1 text-center ${i === picked ? "font-medium text-foreground" : ""}`}
          >
            {shortMonth(pt.month)}
          </span>
        ))}
      </div>
      <button
        className="hover-dim self-start text-xs text-subtle underline"
        onClick={() => setTable((t) => !t)}
      >
        {table ? "Hide numbers" : "Show numbers"}
      </button>
      {table && (
        <table className="w-full text-xs tabular-nums">
          <tbody>
            {card.points.map((pt) => (
              <tr key={pt.month} className="border-t border-border">
                <td className="py-1">{rangeLabel(pt)}</td>
                <td className="py-1 text-right">฿{baht(pt.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Frame>
  );
}

function CompareCard({ card }: { card: Extract<Card, { kind: "compare" }> }) {
  const max = Math.max(...card.lines.flatMap((l) => [l.a, l.b]), 1);
  const total = (k: "a" | "b") => card.lines.reduce((n, l) => n + l[k], 0);
  return (
    <Frame
      title="This month vs last month"
      sub={`${rangeLabel(card.a)} vs ${rangeLabel(card.b)}`}
    >
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-series-1" />{" "}
          {shortMonth(card.a.month)} · ฿{baht(total("a"))}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-series-2" />{" "}
          {shortMonth(card.b.month)} · ฿{baht(total("b"))}
        </span>
      </div>
      {card.lines.length === 0 && (
        <div className="text-subtle">No spending recorded.</div>
      )}
      {card.lines.map((l) => {
        const diff = l.a - l.b;
        return (
          <div key={l.category} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate">{l.category}</span>
              <span className="shrink-0 text-xs text-subtle tabular-nums">
                {diff === 0
                  ? "same"
                  : `${diff > 0 ? "▲ +" : "▼ −"}฿${baht(Math.abs(diff))}`}
              </span>
            </div>
            <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
              <Bar share={l.a / max} color="bg-series-1" />
              <span className="w-16 text-right">฿{baht(l.a)}</span>
              <Bar share={l.b / max} color="bg-series-2" />
              <span className="w-16 text-right text-subtle">฿{baht(l.b)}</span>
            </div>
          </div>
        );
      })}
    </Frame>
  );
}
