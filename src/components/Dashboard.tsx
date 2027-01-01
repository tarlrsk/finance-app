"use client";

// The dashboard: one month at a glance, read from the sheet and added up by code (no AI, free to open).
// Shows the last numbers at once (kept on the phone), then refreshes; pull down to refresh again.
import { useCallback, useEffect, useRef, useState } from "react";
import { BudgetRow, Bar, rangeLabel, shortMonth } from "@/components/Cards";
import { CategorySheet } from "@/components/CategorySheet";
import { dayMonth } from "@/components/DaySettings";
import { baht } from "@/lib/finance/cards";
import { addMonths } from "@/lib/finance/periods";
import type { Dashboard as Data } from "@/lib/finance/dashboard";

const cacheKey = (email: string) =>
  `finance-chat:v1:dashboard:${email.toLowerCase()}`;
const GLIDE_MS = 450;
const PULL_TO_REFRESH = 64; // px pulled to refresh
const PULL_HOLD = 48; // px the page stays down while it loads

function loadCached(email: string): Data | null {
  try {
    const raw = localStorage.getItem(cacheKey(email));
    return raw ? (JSON.parse(raw) as Data) : null;
  } catch {
    return null;
  }
}

export function Dashboard({
  email,
  active,
  version,
  onAuthLost,
  onAsk,
  onOpenChat,
  onSettings,
}: {
  email: string;
  active: boolean; // the dashboard is on screen
  version: number; // goes up when the chat saved something: numbers may have changed
  onAuthLost: () => void;
  onAsk: (text: string) => void; // switch to the chat and send this
  onOpenChat: () => void;
  onSettings: () => void; // open Months & credit cards
}) {
  const [month, setMonth] = useState<string | null>(null); // null: the month today is in
  // Every month loaded so far, so going back to one is instant (it still refreshes quietly). The month
  // today is in starts from what the phone kept from last time.
  const [byMonth, setByMonth] = useState<Record<string, Data>>(() => {
    const c = loadCached(email);
    return c ? { [c.month]: c } : {};
  });
  const [current, setCurrent] = useState<string | null>(
    () => loadCached(email)?.months.at(-1)?.month ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const loadedFor = useRef<string>(""); // month + version last loaded
  const latest = useRef(0); // only the last request decides what's loading or failed
  const scrollRef = useRef<HTMLDivElement>(null);

  const fetchMonth = useCallback(async (m: string | null) => {
    const res = await fetch(`/api/dashboard${m ? `?month=${m}` : ""}`);
    const body = await res.json().catch(() => ({}));
    return { res, body };
  }, []);

  const keep = useCallback(
    (d: Data, isCurrent: boolean) => {
      setByMonth((p) => ({ ...p, [d.month]: d }));
      if (!isCurrent) return;
      setCurrent(d.months.at(-1)!.month);
      try {
        // Only the totals are kept on the phone, not the entries behind them.
        localStorage.setItem(
          cacheKey(email),
          JSON.stringify({ ...d, details: undefined }),
        );
      } catch {
        // storage full or blocked: it just loads each time
      }
    },
    [email],
  );

  const load = useCallback(
    async (m: string | null) => {
      const id = ++latest.current;
      setLoading(true);
      setError("");
      try {
        const { res, body } = await fetchMonth(m);
        if (res.status === 401) return onAuthLost();
        if (!res.ok)
          throw new Error(body.error ?? `Couldn't load (${res.status})`);
        const d = body as Data;
        keep(d, !m); // kept even if another month was picked since: it is right for its own month
        if (id !== latest.current) return;
        setUpdatedAt(Date.now());
      } catch (err) {
        if (id !== latest.current) return;
        setError(
          navigator.onLine
            ? (err as Error).message
            : "No connection. Showing the last numbers.",
        );
      } finally {
        if (id === latest.current) setLoading(false);
      }
    },
    [fetchMonth, keep, onAuthLost],
  );

  // Load when shown, when the month changes, and after the chat saved something.
  useEffect(() => {
    if (!active) return;
    const want = `${month ?? "now"}:${version}`;
    if (loadedFor.current === want) return;
    loadedFor.current = want;
    void load(month);
  }, [active, month, version, load]);

  const [open, setOpen] = useState<string | null>(null); // the category whose details are open
  const pick = (m: string) => {
    setMonth(current && m === current ? null : m);
    setError("");
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Pull down at the top to refresh, like a native app. The pull moves the page with a transform set
  // straight on the element (no React render per finger move, no height animation: both stuttered).
  const startY = useRef<number | null>(null);
  const pullBy = useRef(0);
  const pullRef = useRef<HTMLDivElement>(null);
  const spinnerRef = useRef<SVGSVGElement>(null);
  const [refreshing, setRefreshing] = useState(false); // let go past the line: held open until loaded
  const refresh = () => {
    loadedFor.current = "";
    void load(month);
  };
  const moveTo = (y: number, animate: boolean) => {
    const el = pullRef.current;
    if (!el) return;
    // A layer of its own from the first move until it is back: it only slides, nothing is drawn again.
    if (y) el.style.willChange = "transform";
    el.style.transition = animate
      ? `transform ${GLIDE_MS}ms cubic-bezier(0.2, 0.9, 0.3, 1)`
      : "none";
    el.style.transform = y ? `translateY(${y}px)` : "";
  };
  const showProgress = (p: number) => {
    const s = spinnerRef.current;
    if (!s) return;
    s.style.opacity = String(p);
    s.style.transform = `rotate(${p * 270}deg)`;
  };
  // Loaded, and the new numbers are on the page: it glides back up (after a short spin, so it doesn't snap).
  // Only then does React render again, so nothing else happens during the glide.
  useEffect(() => {
    if (!refreshing || loading) return;
    let done: ReturnType<typeof setTimeout>;
    const t = setTimeout(() => {
      moveTo(0, true);
      done = setTimeout(() => setRefreshing(false), GLIDE_MS);
    }, 350);
    return () => {
      clearTimeout(t);
      clearTimeout(done);
    };
  }, [refreshing, loading]);

  // The month asked for, if it has loaded. Never another month's numbers under this month's name: until
  // it arrives, placeholders (nothing to press).
  const requested = month ?? current;
  const shown = requested ? (byMonth[requested] ?? null) : null;

  return (
    <>
      <div
        ref={scrollRef}
        className="h-full overflow-y-auto overscroll-y-none"
        onTouchStart={(e) => {
          startY.current =
            !refreshing && (scrollRef.current?.scrollTop ?? 0) <= 0
              ? e.touches[0].clientY
              : null;
          pullBy.current = 0;
        }}
        onTouchMove={(e) => {
          if (startY.current === null) return;
          const dy = e.touches[0].clientY - startY.current;
          // Rubber band: it follows the finger less and less.
          const y = dy > 0 ? Math.min(dy * 0.5, PULL_TO_REFRESH * 1.6) : 0;
          pullBy.current = y;
          moveTo(y, false);
          showProgress(Math.min(y / PULL_TO_REFRESH, 1));
        }}
        onTouchEnd={() => {
          if (startY.current === null) return;
          startY.current = null;
          if (pullBy.current >= PULL_TO_REFRESH && !loading) {
            setRefreshing(true);
            moveTo(PULL_HOLD, true);
            refresh();
          } else moveTo(0, true);
        }}
      >
        {/* Room for the floating top controls (Chat sets --top-h). */}
        <div aria-hidden style={{ height: "var(--top-h, 3.5rem)" }} />
        <div
          ref={pullRef}
          className="relative"
          onTransitionEnd={(e) => {
            const el = e.currentTarget;
            if (e.target === el && !el.style.transform)
              el.style.willChange = "";
          }}
        >
          <div
            className="absolute inset-x-0 -top-11 flex h-11 items-center justify-center text-subtle"
            aria-hidden
          >
            <svg
              ref={spinnerRef}
              viewBox="0 0 24 24"
              className={`size-5 ${refreshing ? "animate-spin" : ""}`}
              style={refreshing ? { opacity: 1 } : { opacity: 0 }}
            >
              <circle
                cx="12"
                cy="12"
                r="9"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="42 100"
              />
            </svg>
          </div>
          <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-3 pb-6">
            {current && (
              <MonthStepper
                current={current}
                selected={month ?? current}
                onPick={pick}
              />
            )}

            {error && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm">
                <span className="text-subtle">{error}</span>
                <button
                  className="hover-dim -my-3 shrink-0 py-3 pl-3 font-medium text-accent"
                  onClick={refresh}
                >
                  Try again
                </button>
              </div>
            )}

            {!shown ? (
              !error && <Skeleton />
            ) : (
              <div className="flex flex-col gap-4">
                <Hero d={shown} onSettings={onSettings} />
                <Waiting d={shown} onAsk={onAsk} onOpenChat={onOpenChat} />
                {shown.budget && (
                  <Section title="Budgets">
                    <div className="flex flex-col gap-4">
                      {shown.budget.total && (
                        <BudgetRow
                          line={shown.budget.total}
                          daysLeft={shown.budget.daysLeft}
                          bold
                        />
                      )}
                      {shown.budget.lines.map((l) => (
                        <button
                          key={l.category}
                          aria-haspopup="dialog"
                          className="hover-dim -my-1 py-1 text-left"
                          onClick={() => setOpen(l.category)}
                        >
                          <BudgetRow
                            line={l}
                            daysLeft={shown.budget!.daysLeft}
                          />
                        </button>
                      ))}
                    </div>
                  </Section>
                )}
                {!!shown.cards?.length && (
                  <CreditCards cards={shown.cards} onSettings={onSettings} />
                )}
                <WhereItWent key={shown.month} d={shown} onOpen={setOpen} />
                <Trend d={shown} selected={shown.month} onPick={pick} />
                {shown.commitments && (
                  <Commitments c={shown.commitments} today={shown.today} />
                )}
                <p className="pt-1 text-center text-xs text-subtle">
                  From your Google Sheet
                  {updatedAt
                    ? ` · updated ${new Date(updatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
                    : ""}
                  {" · "}
                  <button
                    className="hover-dim -my-3 py-3 underline"
                    onClick={refresh}
                    disabled={loading}
                  >
                    {loading ? "Updating…" : "Refresh"}
                  </button>
                </p>
              </div>
            )}
          </div>
        </div>
        <div aria-hidden className="h-[env(safe-area-inset-bottom)]" />
      </div>
      {/* Outside the scrolling page, so dragging the sheet doesn't pull the page to refresh. */}
      {open && requested && (
        <CategorySheet
          category={open}
          month={requested}
          d={shown}
          error={loading ? "" : error}
          onRetry={refresh}
          onPick={pick}
          onAsk={(text) => {
            setOpen(null);
            onAsk(text);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-[13px] font-medium tracking-wide text-subtle uppercase">
          {title}
        </h2>
        {aside && (
          <span className="text-xs text-subtle tabular-nums">{aside}</span>
        )}
      </div>
      <div className="rounded-2xl border border-border bg-surface px-4 py-3.5 text-sm">
        {children}
      </div>
    </section>
  );
}

const monthName = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
};

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(2000, i, 1).toLocaleDateString("en-GB", { month: "short" }),
);

/** ‹ December 2026 ›, like Health or Calendar. Tap the name to pick any month; on an earlier month,
 * "Back to this month" under it. */
function MonthStepper({
  current,
  selected,
  onPick,
}: {
  current: string;
  selected: string;
  onPick: (m: string) => void;
}) {
  const isCurrent = selected === current;
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(selected.slice(0, 4)));
  const currentYear = Number(current.slice(0, 4));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const choose = (m: string) => {
    setOpen(false);
    if (m !== selected) onPick(m);
  };
  return (
    <div className="relative flex items-center justify-between gap-2">
      <GlassArrow
        dir={-1}
        label="Earlier month"
        onClick={() => onPick(addMonths(selected, -1))}
      />
      <div className="flex min-w-0 flex-col items-center">
        <button
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setYear(Number(selected.slice(0, 4)));
            setOpen((o) => !o);
          }}
          className="flex h-9 items-center gap-1 rounded-full px-3 text-[17px] font-semibold hover-dim active:bg-muted"
        >
          <span aria-live="polite">{monthName(selected)}</span>
          <svg
            viewBox="0 0 24 24"
            aria-hidden
            className={`size-4 text-subtle motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`}
          >
            <path
              d="m6 9 6 6 6-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {isCurrent ? (
          <div className="text-xs text-subtle">This month</div>
        ) : (
          <button
            onClick={() => onPick(current)}
            className="hover-dim -my-2 py-2 text-xs font-medium text-accent"
          >
            Back to this month
          </button>
        )}
      </div>
      <GlassArrow
        dir={1}
        label="Later month"
        disabled={isCurrent}
        onClick={() => onPick(addMonths(selected, 1))}
      />

      {open && (
        <>
          <button
            aria-label="Close"
            className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-label="Pick a month"
            className="glass-menu pop-in absolute top-full left-1/2 z-40 mt-2 w-[19rem] -translate-x-1/2 rounded-3xl p-3"
          >
            <div className="mb-2 flex items-center justify-between">
              <GlassArrow
                dir={-1}
                label="Earlier year"
                disabled={year <= currentYear - 10}
                onClick={() => setYear((y) => y - 1)}
              />
              <div className="text-[17px] font-semibold tabular-nums">
                {year}
              </div>
              <GlassArrow
                dir={1}
                label="Later year"
                disabled={year >= currentYear}
                onClick={() => setYear((y) => y + 1)}
              />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((name, i) => {
                const m = `${year}-${String(i + 1).padStart(2, "0")}`;
                const on = m === selected;
                const future = m > current;
                return (
                  <button
                    key={m}
                    disabled={future}
                    aria-pressed={on}
                    onClick={() => choose(m)}
                    className={`hover-lift h-11 rounded-full text-[15px] active:scale-105 disabled:opacity-30 motion-safe:transition-transform ${
                      on
                        ? "seg-on font-semibold text-foreground"
                        : m === current
                          ? "font-semibold text-accent"
                          : "text-foreground"
                    }`}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** A round 44 pt glass arrow that grows a little while pressed, like iOS's Liquid Glass controls. */
function GlassArrow({
  dir,
  label,
  disabled,
  onClick,
}: {
  dir: -1 | 1;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="glass hover-lift flex size-11 shrink-0 items-center justify-center rounded-full text-foreground/80 shadow-sm active:scale-110 disabled:opacity-35 disabled:active:scale-100 motion-safe:transition-[transform,opacity] motion-safe:duration-200"
    >
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
        <path
          d={dir === -1 ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

function Hero({ d, onSettings }: { d: Data; onSettings: () => void }) {
  const left = d.income - d.spent;
  const diff =
    d.sameTimeLastMonth === null ? null : d.spent - d.sameTimeLastMonth;
  const day = d.days - d.daysLeft + 1; // days left counts today
  return (
    <section className="rounded-2xl border border-border bg-surface px-5 pt-4 pb-5">
      <div className="flex items-center justify-between gap-3 text-sm text-subtle">
        <span className="min-w-0">
          Spent · {dayMonth(d.from)} – {dayMonth(d.to)}
        </span>
        <button
          onClick={onSettings}
          aria-label="Change the day your month starts"
          className="hover-dim -my-3 shrink-0 py-3 pl-3 font-medium text-accent"
        >
          Change dates
        </button>
      </div>
      <div className="mt-1 text-[40px] leading-tight font-semibold tracking-tight tabular-nums">
        ฿{baht(Math.round(d.spent))}
      </div>
      {diff !== null && (
        <div className="mt-1 text-sm text-subtle tabular-nums">
          {Math.abs(diff) < 1 ? (
            "About the same as this time last month"
          ) : (
            <>
              <span aria-hidden>{diff > 0 ? "▲" : "▼"} </span>฿
              {baht(Math.round(Math.abs(diff)))} {diff > 0 ? "more" : "less"}{" "}
              than this time last month
            </>
          )}
        </div>
      )}
      {d.current && (
        <div className="mt-4">
          <div
            className="h-1 overflow-hidden rounded-full bg-muted"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-subtle/50"
              style={{ width: `${(day / d.days) * 100}%` }}
            />
          </div>
          <div className="mt-1.5 text-xs text-subtle">
            Day {day} of {d.days} · {d.daysLeft}{" "}
            {d.daysLeft === 1 ? "day" : "days"} left
          </div>
        </div>
      )}
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3.5 text-sm">
        <Stat
          label="Income"
          value={d.income > 0 ? `฿${baht(Math.round(d.income))}` : "—"}
        />
        <Stat
          label={left >= 0 ? "Left" : "Over income"}
          value={d.income > 0 ? `฿${baht(Math.round(Math.abs(left)))}` : "—"}
          warn={d.income > 0 && left < 0}
        />
      </div>
    </section>
  );
}

function Stat({
  label,
  value,
  warn,
}: {
  label: string;
  value: string;
  warn?: boolean;
}) {
  return (
    <div>
      <div className="text-xs text-subtle">
        {warn && <span aria-hidden>⚠️ </span>}
        {label}
      </div>
      <div className="mt-0.5 text-lg font-medium tabular-nums">{value}</div>
    </div>
  );
}

function Waiting({
  d,
  onAsk,
  onOpenChat,
}: {
  d: Data;
  onAsk: (t: string) => void;
  onOpenChat: () => void;
}) {
  const w = d.waiting;
  const rows: React.ReactNode[] = [];
  if (w.list?.title)
    rows.push(
      <Row key="list" onClick={onOpenChat} action="Continue">
        Going through {w.list.title} · {w.list.done}/{w.list.total}
      </Row>,
    );
  if (w.reviews > 0 && !w.list?.title)
    rows.push(
      <Row
        key="reviews"
        onClick={() => onAsk("ไล่รายการที่ต้องตรวจทีละอัน")}
        action="Go through"
      >
        {w.reviews} {w.reviews === 1 ? "item" : "items"} to review
      </Row>,
    );
  for (const o of w.theyOwe)
    rows.push(
      <Row key={`in-${o.person}`}>
        {o.person} owes you{" "}
        <span className="tabular-nums">฿{baht(o.amount)}</span>
      </Row>,
    );
  for (const o of w.iOwe)
    rows.push(
      <Row key={`out-${o.person}`}>
        You owe {o.person}{" "}
        <span className="tabular-nums">฿{baht(o.amount)}</span>
      </Row>,
    );
  if (!rows.length) return null;
  return (
    <Section title="Waiting for you">
      <div className="-my-1 flex flex-col divide-y divide-border">{rows}</div>
    </Section>
  );
}

function Row({
  children,
  onClick,
  action,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  action?: string;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {action && (
        <span className="flex shrink-0 items-center gap-1 text-accent">
          {action}
          <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
            <path
              d="m9 6 6 6-6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      )}
    </>
  );
  return onClick ? (
    <button
      onClick={onClick}
      className="hover-dim flex items-center gap-3 py-2.5 text-left active:opacity-60"
    >
      {body}
    </button>
  ) : (
    <div className="flex items-center gap-3 py-2.5">{body}</div>
  );
}

/** Spending per category. Tap one for what is behind it; "Everything else" opens into its categories. */
function WhereItWent({
  d,
  onOpen,
}: {
  d: Data;
  onOpen: (category: string) => void;
}) {
  const [all, setAll] = useState(false);
  const top = d.categories.lines;
  const spentOn = d.details?.filter((x) => x.count > 0);
  // The last line can be several small categories added together.
  const folded = !!spentOn && spentOn.length > top.length;
  const lines = all && spentOn ? spentOn : top;
  const max = Math.max(...lines.map((l) => l.amount), 1);
  return (
    <Section
      title="Where it went"
      aside={lines.length ? "tap for details" : undefined}
    >
      {lines.length === 0 ? (
        <div className="py-1 text-subtle">
          No spending recorded{d.current ? " yet this month" : ""}.
        </div>
      ) : (
        <div className="-my-1 flex flex-col gap-1">
          {lines.map((l, i) => {
            const rest = folded && !all && i === lines.length - 1;
            return (
              <button
                key={l.category}
                aria-haspopup={rest ? undefined : "dialog"}
                aria-expanded={rest ? false : undefined}
                onClick={() => (rest ? setAll(true) : onOpen(l.category))}
                className="hover-dim flex min-h-11 flex-col justify-center gap-1 text-left"
              >
                <span className="flex w-full items-baseline justify-between gap-3">
                  <span className="truncate">{l.category}</span>
                  <span className="flex shrink-0 items-baseline tabular-nums">
                    ฿{baht(Math.round(l.amount))}
                    <span className="ml-1.5 inline-block w-9 text-right text-xs text-subtle">
                      {d.categories.spent > 0
                        ? Math.round((l.amount / d.categories.spent) * 100)
                        : 0}
                      %
                    </span>
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden
                      className={`ml-1 size-3.5 self-center text-subtle ${rest ? "rotate-90" : ""}`}
                    >
                      <path
                        d="m9 6 6 6-6 6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </span>
                <Bar share={l.amount / max} color="bg-series-1" />
              </button>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function Trend({
  d,
  selected,
  onPick,
}: {
  d: Data;
  selected: string;
  onPick: (m: string) => void;
}) {
  const [table, setTable] = useState(false);
  const max = Math.max(...d.months.map((m) => m.spent), 1);
  return (
    <Section title="Last 6 months" aside="tap a month">
      <div className="flex h-36 items-end gap-2" role="list">
        {d.months.map((m) => {
          const on = m.month === selected;
          return (
            <button
              key={m.month}
              role="listitem"
              onClick={() => onPick(m.month)}
              aria-label={`${rangeLabel(m)}: ฿${baht(Math.round(m.spent))}`}
              aria-current={on}
              className="group flex h-full flex-1 flex-col items-center justify-end gap-1 active:opacity-70"
            >
              <span
                className={`text-[11px] tabular-nums ${on ? "font-medium text-foreground" : "invisible text-subtle group-hover:visible"}`}
              >
                ฿{baht(Math.round(m.spent))}
              </span>
              <div
                className={`w-full max-w-9 rounded-t-[4px] bg-series-1 transition-opacity ${on ? "" : "opacity-35 group-hover:opacity-60"}`}
                style={{
                  height:
                    m.spent > 0 ? `max(${(m.spent / max) * 80}%, 4px)` : "2px",
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex gap-2 border-t border-border pt-1.5 text-xs text-subtle">
        {d.months.map((m) => (
          <span
            key={m.month}
            className={`flex-1 text-center ${m.month === selected ? "font-medium text-foreground" : ""}`}
          >
            {shortMonth(m.month)}
          </span>
        ))}
      </div>
      <button
        className="hover-dim mt-0.5 -mb-2 py-3 pr-3 text-xs text-subtle underline"
        onClick={() => setTable((t) => !t)}
      >
        {table ? "Hide numbers" : "Show numbers"}
      </button>
      {table && (
        <table className="mt-1 w-full text-xs tabular-nums">
          <tbody>
            {d.months.map((m) => (
              <tr key={m.month} className="border-t border-border">
                <td className="py-1.5">{rangeLabel(m)}</td>
                <td className="py-1.5 text-right">
                  ฿{baht(Math.round(m.spent))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function Commitments({
  c,
  today,
}: {
  c: NonNullable<Data["commitments"]>;
  today: string;
}) {
  const day = Number(today.slice(8));
  return (
    <Section title="Regular payments" aside={`฿${baht(c.monthly)} / month`}>
      {c.due.length === 0 ? (
        <div className="py-1 text-subtle">Nothing due this month.</div>
      ) : (
        <div className="-my-1 flex flex-col divide-y divide-border">
          {c.due.map((x) => {
            const past = x.day > 0 && x.day < day;
            return (
              <div
                key={x.name}
                className={`flex items-center gap-3 py-2.5 ${past ? "text-subtle" : ""}`}
              >
                <span className="w-14 shrink-0 text-xs text-subtle">
                  {x.day > 0 ? `Day ${x.day}` : "—"}
                </span>
                <span className="min-w-0 flex-1 truncate">{x.name}</span>
                <span className="shrink-0 tabular-nums">฿{baht(x.amount)}</span>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

/** Each credit card: what it charged this cycle, and what is to pay of the last bill. */
function CreditCards({
  cards,
  onSettings,
}: {
  cards: NonNullable<Data["cards"]>;
  onSettings: () => void;
}) {
  return (
    <Section
      title="Credit cards"
      aside={
        <button
          onClick={onSettings}
          className="hover-dim -my-3 py-3 pl-3 text-sm font-medium text-accent"
        >
          Set days
        </button>
      }
    >
      <div className="-my-1 flex flex-col divide-y divide-border">
        {cards.map((c) =>
          c.now ? (
            <div key={c.name} className="flex flex-col gap-1 py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{c.name}</span>
                <span className="shrink-0 tabular-nums">
                  ฿{baht(Math.round(c.now.charged))}
                </span>
              </div>
              <div className="text-xs text-subtle">
                This cycle {dayMonth(c.now.from)} – {dayMonth(c.now.to)}
                {c.now.due && ` · due ${dayMonth(c.now.due)}`}
              </div>
              {c.last && (
                <div className="flex items-baseline justify-between gap-3 text-xs text-subtle">
                  <span className="min-w-0">
                    Last bill ฿{baht(Math.round(c.last.charged))}
                    {c.last.left > 0 &&
                      c.last.due &&
                      ` · due ${dayMonth(c.last.due)}`}
                  </span>
                  <span
                    className={`shrink-0 tabular-nums ${c.last.left > 0 ? "font-medium text-foreground" : ""}`}
                  >
                    {c.last.left > 0
                      ? `฿${baht(Math.round(c.last.left))} to pay`
                      : "✓ Paid"}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <Row key={c.name} onClick={onSettings} action="Set closing day">
              {c.name}
            </Row>
          ),
        )}
      </div>
      <p className="mt-2 border-t border-border pt-2 text-xs text-subtle">
        From what&apos;s in your sheet. The bank&apos;s bill can differ.
      </p>
    </Section>
  );
}

/** Shapes of the cards while a month loads: a soft pulse, nothing to press. */
function Skeleton() {
  const bar = (w: string, h = "h-3") => (
    <div className={`${h} ${w} rounded-full bg-muted`} />
  );
  return (
    <div
      className="flex animate-pulse flex-col gap-4"
      role="status"
      aria-label="Loading this month"
    >
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface px-5 pt-5 pb-6">
        {bar("w-16")}
        {bar("w-48", "h-10")}
        {bar("w-56")}
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-4">
          {bar("w-24", "h-5")}
          {bar("w-24", "h-5")}
        </div>
      </div>
      {[3, 4].map((n) => (
        <div key={n} className="flex flex-col gap-2">
          <div className="px-1">{bar("w-28")}</div>
          <div className="flex flex-col gap-4 rounded-2xl border border-border bg-surface px-4 py-4">
            {Array.from({ length: n }, (_, i) => (
              <div key={i} className="flex flex-col gap-2">
                {bar(i % 2 ? "w-32" : "w-40")}
                {bar("w-full", "h-1.5")}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
