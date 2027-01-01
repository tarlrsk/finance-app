"use client";

// What is behind one category's amount (Overview → tap a category): the change from the month before and
// what caused it, the last months, the kinds and shops, and every entry. Numbers by code, no AI; only
// "Ask in the chat" uses AI credit.
import { useEffect, useRef, useState } from "react";
import { Bar, rangeLabel, shortMonth } from "@/components/Cards";
import { dayMonth } from "@/components/DaySettings";
import { useSwipeToClose } from "@/components/useSwipeToClose";
import { baht } from "@/lib/finance/cards";
import {
  mainChanges,
  type CategoryDetail,
  type Part,
} from "@/lib/finance/category-detail";
import type { Dashboard } from "@/lib/finance/dashboard";

const FIRST_SHOPS = 6;
const FIRST_ENTRIES = 10;

/** Whole baht; a refund is below zero. */
const money = (n: number) =>
  `${n < 0 ? "−" : ""}฿${baht(Math.abs(Math.round(n)))}`;
const times = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;

export function CategorySheet({
  category,
  month,
  d,
  error,
  onRetry,
  onPick,
  onAsk,
  onClose,
}: {
  category: string;
  month: string; // the month asked for, also while it loads
  d: Dashboard | null; // null or without details: still loading
  error: string;
  onRetry: () => void;
  onPick: (month: string) => void;
  onAsk: (text: string) => void;
  onClose: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  useSwipeToClose(sheetRef, backdropRef, onClose);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Escape closes it; focus goes into the sheet and back to the category afterwards.
  useEffect(() => {
    const opener = document.activeElement;
    sheetRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  const c = d?.details?.find((x) => x.category === category);
  const name = new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="fixed inset-0 z-40">
      <button
        ref={backdropRef}
        type="button"
        tabIndex={-1}
        aria-label="Close"
        onClick={onClose}
        className="fade-in will-change-[opacity] absolute inset-0 cursor-default bg-black/30"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={category}
        tabIndex={-1}
        className="sheet-in will-change-transform absolute inset-x-0 bottom-0 mx-auto flex h-[88dvh] max-w-2xl flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-[30px] bg-background px-4 pt-2.5 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-sm shadow-[0_-8px_30px_rgb(0_0_0/0.15)] outline-none [&>*]:shrink-0"
      >
        <div
          aria-hidden
          className="mx-auto h-[5px] w-10 rounded-full bg-border"
        />
        <header className="flex items-start justify-between gap-3 px-1">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{category}</h2>
            <div className="text-xs text-subtle" aria-live="polite">
              {d ? rangeLabel(d) : name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="hover-dim -my-2 shrink-0 py-3 pl-4 font-medium text-accent"
          >
            Done
          </button>
        </header>

        {d?.details ? (
          <Details
            key={d.month}
            c={
              c ?? {
                category,
                amount: 0,
                count: 0,
                before: { amount: 0, count: 0 },
                months: [],
                kinds: [],
                shops: [],
                entries: [],
              }
            }
            d={d}
            onPick={onPick}
            onAsk={() =>
              onAsk(
                `ทำไม "${category}" ${d.current ? "เดือนนี้" : `เดือน ${name}`} ถึงใช้ไปเท่านี้ เทียบกับเดือนก่อนหน้า`,
              )
            }
          />
        ) : error ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
            <span className="text-subtle">{error}</span>
            <button
              className="hover-dim -my-3 shrink-0 py-3 pl-3 font-medium text-accent"
              onClick={onRetry}
            >
              Try again
            </button>
          </div>
        ) : (
          <div
            role="status"
            aria-label="Loading the details"
            className="flex animate-pulse flex-col gap-4"
          >
            {["h-28", "h-48", "h-56"].map((h) => (
              <div
                key={h}
                className={`${h} rounded-2xl border border-border bg-surface`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Details({
  c,
  d,
  onPick,
  onAsk,
}: {
  c: CategoryDetail;
  d: Dashboard;
  onPick: (month: string) => void;
  onAsk: () => void;
}) {
  const diff = c.amount - c.before.amount;
  const than = d.current ? "this time last month" : "the month before";
  const causes = mainChanges(c);
  const share =
    d.spent > 0 && c.amount > 0 ? Math.round((c.amount / d.spent) * 100) : null;
  return (
    <>
      <Box>
        <div className="text-[32px] leading-tight font-semibold tracking-tight tabular-nums">
          {money(c.amount)}
        </div>
        <div className="mt-0.5 text-xs text-subtle">
          {times(c.count)}
          {share !== null && ` · ${share}% of all spending`}
        </div>
        <div className="mt-3 border-t border-border pt-3 tabular-nums">
          {Math.abs(diff) < 1 ? (
            `About the same as ${than}`
          ) : (
            <>
              <span aria-hidden>{diff > 0 ? "▲" : "▼"} </span>
              {money(Math.abs(diff))} {diff > 0 ? "more" : "less"} than {than}
            </>
          )}
          <div className="mt-0.5 text-xs text-subtle">
            {d.current ? "Then" : "That month"}: {money(c.before.amount)},{" "}
            {times(c.before.count)}
          </div>
          {causes.length > 0 && (
            <div className="mt-2 text-xs text-subtle">
              Mostly from{" "}
              {causes.map((x, i) => (
                <span key={x.name}>
                  {i > 0 && " and "}
                  <span className="font-medium text-foreground">
                    {x.name}
                  </span>{" "}
                  ({x.diff > 0 ? "+" : "−"}฿{baht(Math.abs(Math.round(x.diff)))}
                  )
                </span>
              ))}
            </div>
          )}
        </div>
      </Box>

      {c.months.length > 0 && (
        <Months
          c={c}
          title={
            c.months.at(-1)?.month === d.months.at(-1)?.month
              ? "Last 6 months"
              : "6 months up to this one"
          }
          selected={d.month}
          onPick={onPick}
        />
      )}
      {c.kinds.length > 0 && (
        <Parts title="By type" versus={than} parts={c.kinds} />
      )}
      {c.shops.length > 0 && (
        <Parts title="By shop or note" versus={than} parts={c.shops} />
      )}
      <Entries c={c} />

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={onAsk}
          className="hover-fill h-12 w-full rounded-2xl bg-accent font-semibold text-accent-foreground"
        >
          Ask why in the chat
        </button>
        <span className="text-xs text-subtle">Uses AI credit</span>
      </div>
    </>
  );
}

function Box({
  title,
  aside,
  children,
}: {
  title?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      {title && (
        <div className="flex items-baseline justify-between px-1">
          <h3 className="text-[13px] font-medium tracking-wide text-subtle uppercase">
            {title}
          </h3>
          {aside && <span className="text-xs text-subtle">{aside}</span>}
        </div>
      )}
      <div className="rounded-2xl border border-border bg-surface px-4 py-3.5">
        {children}
      </div>
    </section>
  );
}

/** This category per month; tapping one shows that month (in the sheet and on the page behind). */
function Months({
  c,
  title,
  selected,
  onPick,
}: {
  c: CategoryDetail;
  title: string;
  selected: string;
  onPick: (month: string) => void;
}) {
  const max = Math.max(...c.months.map((m) => m.amount), 1);
  return (
    <Box title={title} aside="tap a month">
      <div className="flex h-32 items-stretch gap-2">
        {c.months.map((m) => {
          const on = m.month === selected;
          return (
            <button
              key={m.month}
              type="button"
              onClick={() => !on && onPick(m.month)}
              aria-label={`${rangeLabel(m)}: ${money(m.amount)}`}
              aria-current={on}
              className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
            >
              <span
                className={`text-[11px] whitespace-nowrap tabular-nums ${on ? "font-medium text-foreground" : "text-subtle"}`}
              >
                {baht(Math.round(m.amount))}
              </span>
              <div
                className={`w-full max-w-9 rounded-t-[4px] bg-series-1 ${on ? "" : "opacity-35 group-hover:opacity-60"}`}
                style={{
                  height:
                    m.amount > 0
                      ? `max(${(m.amount / max) * 65}%, 4px)`
                      : "2px",
                }}
              />
              <span
                className={`w-full border-t border-border pt-1.5 text-xs ${on ? "font-medium text-foreground" : "text-subtle"}`}
              >
                {shortMonth(m.month)}
              </span>
            </button>
          );
        })}
      </div>
    </Box>
  );
}

function Parts({
  title,
  versus,
  parts,
}: {
  title: string;
  versus: string;
  parts: Part[];
}) {
  const [all, setAll] = useState(false);
  const shown = all ? parts : parts.slice(0, FIRST_SHOPS);
  const max = Math.max(...parts.map((p) => p.amount), 1);
  return (
    <Box title={title} aside={`vs ${versus}`}>
      <div className="flex flex-col gap-3">
        {shown.map((p, i) => {
          const diff = Math.round(p.amount - p.before);
          return (
            <div key={`${p.name}-${i}`} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  {p.name || "No type"}
                  {p.count > 1 && (
                    <span className="ml-1.5 text-xs text-subtle">
                      ×{p.count}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-baseline tabular-nums">
                  {money(p.amount)}
                  <span className="ml-2 w-[4.5rem] text-right text-xs text-subtle">
                    {diff === 0
                      ? "same"
                      : `${diff > 0 ? "▲" : "▼"} ฿${baht(Math.abs(diff))}`}
                  </span>
                </span>
              </div>
              <Bar share={p.amount / max} color="bg-series-1" />
            </div>
          );
        })}
      </div>
      {parts.length > FIRST_SHOPS && (
        <More onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${parts.length}`}
        </More>
      )}
    </Box>
  );
}

function Entries({ c }: { c: CategoryDetail }) {
  const [order, setOrder] = useState<"biggest" | "newest">("biggest");
  const [all, setAll] = useState(false);
  if (!c.entries.length)
    return (
      <Box title="Entries">
        <div className="text-subtle">Nothing recorded this month.</div>
      </Box>
    );
  const sorted =
    order === "newest"
      ? c.entries
      : [...c.entries].sort((a, b) => b.amount - a.amount);
  const shown = all ? sorted : sorted.slice(0, FIRST_ENTRIES);
  return (
    <Box
      title="Entries"
      aside={
        <span className="flex gap-4">
          {(["biggest", "newest"] as const).map((o) => (
            <button
              key={o}
              type="button"
              aria-pressed={order === o}
              onClick={() => setOrder(o)}
              className={`hover-dim -my-3 py-3 ${order === o ? "font-semibold text-foreground" : "text-subtle"}`}
            >
              {o === "biggest" ? "Biggest" : "Newest"}
            </button>
          ))}
        </span>
      }
    >
      <div className="-my-1 flex flex-col divide-y divide-border">
        {shown.map((e) => (
          <div key={e.id} className="flex items-baseline gap-3 py-2.5">
            <span className="w-12 shrink-0 text-xs text-subtle tabular-nums">
              {dayMonth(e.date)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{e.label}</span>
              {(e.sub || e.account) && (
                <span className="block truncate text-xs text-subtle">
                  {[e.sub, e.account].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
            <span className="shrink-0 tabular-nums">
              {e.amount < 0 ? "−" : ""}฿{baht(Math.abs(e.amount))}
            </span>
          </div>
        ))}
      </div>
      {c.entries.length > FIRST_ENTRIES && (
        <More onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${c.entries.length}`}
        </More>
      )}
    </Box>
  );
}

function More({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover-dim mt-1 -mb-2 py-3 pr-3 text-xs text-subtle underline"
    >
      {children}
    </button>
  );
}
