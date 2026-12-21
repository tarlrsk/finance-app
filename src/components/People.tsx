"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatDollars,
  type HistoryEntry,
  type PeopleAction,
  type PeopleData,
  type PersonRow,
  type Plan,
} from "@/lib/credit";

// The People & AI credit page (owners only): who can use the app, each prepaid person's credit, top-ups,
// and the settings. Every change is also written to the "AI credit" tab of the owner's sheet by the server.

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));
const COLORS = [
  "#257de0",
  "#c0587e",
  "#f47230",
  "#2f6f4f",
  "#8a5cc2",
  "#b8860b",
  "#3a8f8f",
];

const colorOf = (id: string) =>
  COLORS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
const shortDate = (d: string) =>
  `${Number(d.slice(8, 10))} ${SHORT_MONTHS[Number(d.slice(5, 7)) - 1] ?? ""}`;

type Form =
  | { kind: "invite" }
  | { kind: "settings" }
  | { kind: "amount"; mode: "topup" | "set"; person: PersonRow };

export function People({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<PeopleData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/people", { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Couldn't load the list.");
      setData(body as PeopleData);
      setError(null);
      if (body.warning) setNote(body.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No connection.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once when the page opens
    void load();
  }, [load]);

  /** Sends one change; returns true when it was saved. */
  async function act(action: PeopleAction): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNote(body.error ?? "Couldn't save. Try again.");
        return false;
      }
      setData(body as PeopleData);
      setNote(body.warning ?? null);
      return true;
    } catch {
      setNote("No connection. Nothing was changed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const person = data?.people.find((p) => p.id === openId) ?? null;
  const owners = data?.people.filter((p) => p.admin) ?? [];
  const total = data?.people.reduce((n, p) => n + p.used, 0) ?? 0;
  const mine = owners.reduce((n, p) => n + p.used, 0);
  const month = data ? MONTH_NAMES[Number(data.month.slice(5, 7)) - 1] : "";

  return (
    <div className="absolute inset-0 z-30 overflow-y-auto overscroll-contain bg-background">
      <div className="sticky top-0 z-10 flex h-14 items-center px-3 pt-[env(safe-area-inset-top)] box-content">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to the chat"
          className="glass hover-lift flex size-11 items-center justify-center rounded-full text-xl text-foreground/80 shadow-sm active:scale-110 motion-safe:transition-transform motion-safe:duration-200"
        >
          ‹
        </button>
      </div>

      <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div>
          <h1 className="text-[28px] leading-tight font-extrabold tracking-tight">
            People &amp; AI credit
          </h1>
          {data && !data.problem && (
            <p className="mt-1 text-sm text-subtle">
              {month} · AI cost so far {formatDollars(total)}
              {total > 0 &&
                ` (you ${formatDollars(mine)}, others ${formatDollars(total - mine)})`}
            </p>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-danger/40 px-4 py-3 text-sm text-danger">
            {error}{" "}
            <button className="hover-dim underline" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {data?.problem && (
          <div className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-subtle">
            {data.problem}
          </div>
        )}
        {note && (
          <div
            role="status"
            className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-subtle"
          >
            {note}
          </div>
        )}

        {!data && !error && (
          <div
            role="status"
            aria-label="Loading"
            className="flex flex-col gap-2"
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-16 animate-pulse rounded-2xl bg-muted"
              />
            ))}
          </div>
        )}

        {data && !data.problem && (
          <>
            <ul className="overflow-hidden rounded-[20px] border border-border bg-surface">
              {data.people.map((p, i) => (
                <li key={p.id} className={i ? "border-t border-border" : ""}>
                  <PersonLine
                    person={p}
                    low={data.settings.warn}
                    onOpen={p.admin ? undefined : () => setOpenId(p.id)}
                  />
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => setForm({ kind: "invite" })}
              className="hover-fill flex h-12 items-center justify-center rounded-full bg-muted font-semibold active:opacity-70"
            >
              + Add someone
            </button>

            <h2 className="px-1.5 pt-1 text-[13px] font-semibold tracking-wide text-subtle uppercase">
              Settings
            </h2>
            <button
              type="button"
              onClick={() => setForm({ kind: "settings" })}
              className="overflow-hidden rounded-[20px] border border-border bg-surface text-left hover:bg-muted/50 active:bg-muted"
            >
              {[
                [
                  "Starting credit for new people",
                  formatDollars(data.settings.start),
                ],
                ['"Running low" warning at', formatDollars(data.settings.warn)],
              ].map(([k, v], i) => (
                <div
                  key={k}
                  className={`flex items-center justify-between px-4 py-3.5 ${i ? "border-t border-border" : ""}`}
                >
                  <span>{k}</span>
                  <span className="text-subtle">{v} ›</span>
                </div>
              ))}
            </button>
            {data.record && (
              <div className="flex items-center justify-between gap-3 rounded-[20px] border border-border bg-surface px-4 py-3.5">
                <div className="min-w-0">
                  <div>Record kept in</div>
                  <div className="text-xs text-subtle">
                    &quot;AI credit&quot; tab · once a day a snapshot of
                    everyone&apos;s credit
                    {data.record.waiting > 0 &&
                      ` · ${data.record.waiting} waiting`}
                  </div>
                </div>
                {data.record.mine ? (
                  <span className="shrink-0 text-subtle">Your sheet</span>
                ) : (
                  <div className="shrink-0 text-right text-sm">
                    <div className="text-subtle">
                      {data.record.keeper}&apos;s sheet
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act({ action: "keeper" })}
                      className="hover-dim -my-2 py-2 font-semibold text-accent disabled:opacity-60"
                    >
                      Use mine
                    </button>
                  </div>
                )}
              </div>
            )}
            <p className="px-1.5 text-xs leading-relaxed text-subtle">
              Owners (set in Vercel) are always allowed and never limited. Every
              change here is added to the record: straight away from the owner
              who keeps it, or the next time they open this page.
            </p>
          </>
        )}
      </div>

      {person && data && (
        <PersonSheet
          person={person}
          settings={data.settings}
          busy={busy}
          onClose={() => setOpenId(null)}
          act={act}
          onAmount={(mode) => setForm({ kind: "amount", mode, person })}
        />
      )}
      {form && data && (
        <FormPanel
          form={form}
          settings={data.settings}
          busy={busy}
          onClose={() => setForm(null)}
          act={act}
        />
      )}
    </div>
  );
}

/** A small turning circle for "working on it". */
function Spinner() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 animate-spin motion-reduce:animate-none"
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PersonLine({
  person: p,
  low,
  onOpen,
}: {
  person: PersonRow;
  low: number;
  onOpen?: () => void;
}) {
  const isLow = p.left !== null && p.left < low;
  const body = (
    <>
      <span
        aria-hidden
        className="flex size-[38px] shrink-0 items-center justify-center rounded-full text-[15px] font-bold text-white"
        style={{ background: colorOf(p.id) }}
      >
        {(p.name[0] ?? "?").toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">
          {p.name}
          {p.admin && (
            <span className="ml-1.5 rounded-md bg-accent/12 px-1.5 py-0.5 align-[2px] text-[11px] font-bold text-accent">
              OWNER
            </span>
          )}
        </span>
        <span className="block text-[13px] leading-snug text-subtle">
          {p.seen
            ? `${formatDollars(p.used)} this month · ${formatDollars(p.total)} total`
            : "Added · hasn't opened the app yet"}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {p.left === null ? (
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-subtle">
            Unlimited
          </span>
        ) : (
          <span
            className={`font-bold tabular-nums ${isLow ? "text-[#9a6a00] dark:text-status-warning" : ""}`}
          >
            {isLow && <span aria-label="running low">⚠ </span>}
            {formatDollars(p.left)} left
          </span>
        )}
      </span>
      {onOpen && (
        <span aria-hidden className="text-xl text-subtle/60">
          ›
        </span>
      )}
    </>
  );
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-muted/50 active:bg-muted"
    >
      {body}
    </button>
  ) : (
    <div className="flex min-h-[60px] items-center gap-3 px-3.5 py-3">
      {body}
    </div>
  );
}

function PlanSwitch({
  plan,
  start,
  disabled,
  onPick,
}: {
  plan: Plan;
  start?: number;
  disabled?: boolean;
  onPick: (p: Plan) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Plan"
      className="flex rounded-[14px] bg-muted p-[3px]"
    >
      {(["prepaid", "unlimited"] as const).map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={plan === p}
          disabled={disabled}
          onClick={() => onPick(p)}
          className={`min-h-10 flex-1 rounded-[11px] px-2 text-[14.5px] font-semibold ${
            plan === p
              ? "bg-[var(--seg-on)] text-foreground shadow-sm"
              : "text-subtle"
          }`}
        >
          {p === "prepaid"
            ? start === undefined
              ? "Prepaid"
              : `Prepaid · ${formatDollars(start)}`
            : "Unlimited"}
        </button>
      ))}
    </div>
  );
}

function historyLine(e: HistoryEntry): [string, string] {
  const amount = (s?: number) =>
    s === undefined ? "" : formatDollars(s / 1_000_000);
  switch (e.k) {
    case "start":
      return ["starting credit", `+${amount(e.a)}`];
    case "topup":
      return (e.a ?? 0) < 0
        ? ["correction", amount(e.a)]
        : ["top-up", `+${amount(e.a)}`];
    case "set":
      return [`set (was ${amount(e.was)})`, amount(e.a)];
    case "plan":
      return [e.p === "unlimited" ? "→ Unlimited" : "→ Prepaid", ""];
    case "invite":
      return [e.p === "unlimited" ? "added · unlimited" : "added", ""];
    case "rename":
      return ["renamed", ""];
  }
}

/**
 * Pull a bottom sheet down to close it, like the phone's own sheets. It starts only when the sheet is
 * scrolled to the top (otherwise the finger scrolls it), follows the finger, and closes past ~90px or on a
 * quick flick; otherwise it springs back.
 */
function useSwipeToClose(
  sheet: React.RefObject<HTMLDivElement | null>,
  backdrop: React.RefObject<HTMLButtonElement | null>,
  onClose: () => void,
) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    let startY = 0;
    let startT = 0;
    let dy = 0;
    let pulling = false;
    let tracking = false;
    let inner: HTMLElement | null = null;
    const move = (y: number) => {
      el.style.transform = y ? `translateY(${y}px)` : "";
      if (backdrop.current)
        backdrop.current.style.opacity = String(
          Math.max(0, 1 - y / el.offsetHeight),
        );
    };
    const settle = (to: number, done?: () => void) => {
      el.style.transition = "transform 200ms ease-out";
      if (backdrop.current)
        backdrop.current.style.transition = "opacity 200ms ease-out";
      move(to);
      window.setTimeout(() => {
        el.style.transition = "";
        if (backdrop.current) backdrop.current.style.transition = "";
        done?.();
      }, 200);
    };
    const onStart = (e: TouchEvent) => {
      // Inside the history list, pull-to-close starts only once that list is at its top too.
      inner =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-scroll]")
          : null;
      tracking =
        el.scrollTop <= 0 &&
        (inner?.scrollTop ?? 0) <= 0 &&
        e.touches.length === 1;
      pulling = false;
      dy = 0;
      startY = e.touches[0].clientY;
      startT = e.timeStamp;
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      dy = e.touches[0].clientY - startY;
      if (!pulling) {
        if (dy <= 0 || el.scrollTop > 0 || (inner?.scrollTop ?? 0) > 0) {
          tracking = false; // scrolling the sheet up: leave it to the browser
          return;
        }
        pulling = true;
      }
      e.preventDefault(); // the sheet follows the finger instead of the page bouncing
      move(Math.max(0, dy));
    };
    const onEnd = (e: TouchEvent) => {
      if (!pulling) return;
      pulling = tracking = false;
      const speed = dy / Math.max(1, e.timeStamp - startT); // px per ms
      if (dy > 90 || (dy > 30 && speed > 0.5))
        settle(el.offsetHeight, () => close.current());
      else settle(0);
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [sheet, backdrop]);
}

function PersonSheet({
  person: p,
  settings,
  busy,
  onClose,
  act,
  onAmount,
}: {
  person: PersonRow;
  settings: PeopleData["settings"];
  busy: boolean;
  onClose: () => void;
  act: (a: PeopleAction) => Promise<boolean>;
  onAmount: (mode: "topup" | "set") => void;
}) {
  // Nothing is saved until Save: the plan and the credit to add are a draft.
  const [plan, setPlan] = useState<Plan>(p.plan);
  const [pick, setPick] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const changed = plan !== p.plan || pick !== null;
  const after = plan === "prepaid" ? p.balance + (pick ?? 0) : null;

  async function save() {
    setSaving(true);
    let ok = true;
    if (plan !== p.plan) ok = await act({ action: "plan", id: p.id, plan });
    if (ok && plan === "prepaid" && pick !== null)
      ok = await act({ action: "topup", id: p.id, amount: pick });
    setSaving(false);
    if (ok) onClose();
  }
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  useSwipeToClose(sheetRef, backdropRef, onClose);
  const history = p.history ?? [];

  const isLow = p.left !== null && p.left < settings.warn;

  return (
    <div className="fixed inset-0 z-40">
      <button
        ref={backdropRef}
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fade-in absolute inset-0 cursor-default bg-black/30"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-label={p.name}
        className="sheet-in absolute overscroll-contain [&>*]:shrink-0 inset-x-0 bottom-0 mx-auto flex h-[85dvh] max-w-2xl flex-col gap-3.5 overflow-y-auto rounded-t-[30px] bg-background px-[18px] pt-2.5 pb-[max(1.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgb(0_0_0/0.15)]"
      >
        <div
          aria-hidden
          className="mx-auto h-[5px] w-10 shrink-0 rounded-full bg-border"
        />
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-[38px] shrink-0 items-center justify-center rounded-full font-bold text-white"
            style={{ background: colorOf(p.id) }}
          >
            {(p.name[0] ?? "?").toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="truncate text-lg font-semibold">{p.name}</span>
              <button
                type="button"
                disabled={busy}
                className="hover-dim shrink-0 text-xs text-subtle underline"
                onClick={() => {
                  const name = prompt("Name to show you", p.name)?.trim();
                  if (name && name !== p.name)
                    void act({ action: "rename", id: p.id, name });
                }}
              >
                Rename
              </button>
            </div>
            <div className="truncate text-[13px] text-subtle">{p.email}</div>
          </div>
          <div className="shrink-0 text-right">
            {p.left === null ? (
              <span className="font-semibold text-subtle">Unlimited</span>
            ) : (
              <>
                <div
                  className={`text-xl font-bold tabular-nums ${isLow ? "text-[#9a6a00] dark:text-status-warning" : ""}`}
                >
                  {formatDollars(p.left)}
                </div>
                <div className="text-xs text-subtle">left</div>
              </>
            )}
          </div>
        </div>

        <PlanSwitch plan={plan} disabled={saving} onPick={setPlan} />

        {plan === "prepaid" && (
          <>
            <h3 className="px-1 text-[13px] font-semibold tracking-wide text-subtle uppercase">
              Add credit
            </h3>
            <div className="grid grid-cols-4 gap-2">
              {[1, 2, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={pick === n}
                  disabled={saving}
                  onClick={() => setPick(pick === n ? null : n)}
                  className={`h-12 rounded-2xl border text-[15.5px] font-bold ${
                    pick === n
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border bg-surface hover:bg-muted/50"
                  }`}
                >
                  +${n}
                </button>
              ))}
              <button
                type="button"
                // These two open their own form and save from there; only once the plan is saved.
                disabled={saving || plan !== p.plan}
                onClick={() => onAmount("topup")}
                className="h-12 rounded-2xl border border-border bg-surface text-sm font-semibold hover:bg-muted/50 disabled:opacity-40"
              >
                Other…
              </button>
            </div>
            <button
              type="button"
              disabled={saving || plan !== p.plan}
              onClick={() => onAmount("set")}
              className="hover-dim -mt-1 self-center py-2 text-sm text-subtle underline disabled:opacity-40"
            >
              Set credit to an exact amount…
            </button>
          </>
        )}

        {changed && (
          <div className="fade-in flex flex-col gap-1.5">
            <div className="text-center text-sm text-subtle">
              {[
                plan !== p.plan &&
                  (plan === "unlimited" ? "Unlimited" : "Back to prepaid"),
                after !== null &&
                  `${pick ? `+$${pick} → ` : ""}${formatDollars(after)} left`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setPlan(p.plan);
                  setPick(null);
                }}
                className="hover-fill h-[50px] flex-1 rounded-full bg-muted font-semibold disabled:opacity-60"
              >
                Undo
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="hover-fill inline-flex h-[50px] flex-[2] items-center justify-center gap-2 rounded-full bg-accent font-semibold text-accent-foreground disabled:opacity-60"
              >
                {saving && <Spinner />}
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        )}

        <h3 className="px-1 text-[13px] font-semibold tracking-wide text-subtle uppercase">
          History
        </h3>
        {/* The sheet has a fixed height; this list fills what's left and scrolls on its own. */}
        <div className="flex min-h-24 grow basis-0 flex-col">
          <div
            data-scroll
            className="min-h-0 overflow-y-auto overscroll-contain rounded-[20px] border border-border bg-surface text-sm"
          >
            {history.length === 0 ? (
              <div className="px-3.5 py-3 text-subtle">Nothing yet.</div>
            ) : (
              history.slice(0, 20).map((e, i) => {
                const [what, amount] = historyLine(e);
                return (
                  <div
                    key={i}
                    className={`flex justify-between gap-3 px-3.5 py-2.5 ${i ? "border-t border-border" : ""}`}
                  >
                    <span>
                      {shortDate(e.d)} · {what}
                    </span>
                    <span className="font-semibold tabular-nums">{amount}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
        <p className="text-center text-xs text-subtle">
          The full history is in your sheet (AI credit tab).
        </p>
        <button
          type="button"
          disabled={busy}
          className="hover-dim py-1.5 text-[15px] font-semibold text-danger disabled:opacity-60"
          onClick={async () => {
            if (
              !confirm(
                `Remove ${p.name}? They can't use the app from their next message. Their own Google Sheet stays theirs.`,
              )
            )
              return;
            if (await act({ action: "remove", id: p.id })) onClose();
          }}
        >
          Remove {p.name}&apos;s access
        </button>
      </div>
    </div>
  );
}

/** Forms with typing sit at the top of the screen, so the keyboard never covers them. */
function FormPanel({
  form,
  settings,
  busy,
  onClose,
  act,
}: {
  form: Form;
  settings: PeopleData["settings"];
  busy: boolean;
  onClose: () => void;
  act: (a: PeopleAction) => Promise<boolean>;
}) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<Plan>("prepaid");
  const [amount, setAmount] = useState("");
  const [start, setStart] = useState(String(settings.start));
  const [warn, setWarn] = useState(String(settings.warn));

  const input =
    "h-[52px] w-full rounded-2xl border border-border bg-surface px-3.5 text-base outline-none focus:border-accent";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    let ok = false;
    if (form.kind === "invite") {
      ok = await act({
        action: "invite",
        email: email.trim(),
        name: name.trim(),
        plan,
      });
    } else if (form.kind === "settings") {
      ok = await act({
        action: "settings",
        start: Number(start),
        warn: Number(warn),
      });
    } else {
      const n = Number(amount.replace(/[$,\s]/g, "").replace("−", "-"));
      if (!Number.isFinite(n) || (form.mode === "topup" && n === 0)) return;
      ok = await act({ action: form.mode, id: form.person.id, amount: n });
    }
    if (ok) onClose();
  }

  const title =
    form.kind === "invite"
      ? "Add someone"
      : form.kind === "settings"
        ? "Settings"
        : form.mode === "topup"
          ? `Add credit for ${form.person.name}`
          : `Set ${form.person.name}'s credit to`;

  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fade-in absolute inset-0 cursor-default bg-black/30"
      />
      <form
        role="dialog"
        aria-label={title}
        onSubmit={submit}
        className="glass-menu pop-in absolute inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] mx-auto flex max-w-md flex-col gap-3 rounded-[26px] p-4"
      >
        <div className="text-lg font-semibold">{title}</div>
        {form.kind === "invite" && (
          <>
            <input
              className={input}
              type="email"
              inputMode="email"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Their Gmail address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
              required
            />
            <input
              className={input}
              placeholder="Name to show you (e.g. Mint)"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
            />
            <PlanSwitch plan={plan} start={settings.start} onPick={setPlan} />
            <p className="text-xs leading-relaxed text-subtle">
              They sign in with this Google account at the app&apos;s address.
              Send them the link yourself (LINE, etc.): the app sends no email.
            </p>
          </>
        )}
        {form.kind === "amount" && (
          <>
            <input
              className={input}
              inputMode="decimal"
              placeholder={
                form.mode === "topup"
                  ? "$ amount (−5 to take back)"
                  : "$ amount"
              }
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              autoFocus
              required
            />
            <p className="text-xs leading-relaxed text-subtle">
              {form.mode === "topup"
                ? "A minus amount corrects a mistake. It's kept in the history either way."
                : `Now ${formatDollars(form.person.left ?? 0)}. The history will show what it was before.`}
            </p>
          </>
        )}
        {form.kind === "settings" && (
          <>
            {(
              [
                ["Starting credit for new people ($)", start, setStart],
                ['"Running low" warning at ($)', warn, setWarn],
              ] as const
            ).map(([label, value, set]) => (
              <label
                key={label}
                className="flex flex-col gap-1 text-sm text-subtle"
              >
                {label}
                <input
                  className={`${input} text-foreground`}
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  required
                />
              </label>
            ))}
            <p className="text-xs leading-relaxed text-subtle">
              Credit is in US dollars, what Claude charges: a reply costs
              exactly what it cost you.
            </p>
          </>
        )}
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="hover-fill h-12 flex-1 rounded-full bg-muted font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="hover-fill inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-accent font-semibold text-accent-foreground disabled:opacity-60"
          >
            {busy && <Spinner />}
            {form.kind === "invite"
              ? busy
                ? "Adding…"
                : "Add"
              : form.kind === "settings"
                ? busy
                  ? "Saving…"
                  : "Save"
                : form.mode === "topup"
                  ? busy
                    ? "Adding…"
                    : "Add"
                  : busy
                    ? "Setting…"
                    : "Set"}
          </button>
        </div>
      </form>
    </div>
  );
}
