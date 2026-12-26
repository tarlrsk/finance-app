"use client";

// Months & credit cards: the day the user's month starts, and each card's closing and due day. The same
// settings as saying them in the chat; here so people can see that they can be changed.
import { useCallback, useEffect, useState } from "react";
import { cycleContaining } from "@/lib/finance/card-cycles";
import { periodContaining } from "@/lib/finance/periods";
import type {
  DaySettings as Settings,
  DaySettingsChange,
} from "@/lib/settings-protocol";

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** "22 Dec" */
export const dayMonth = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", {
    month: "long",
  });

export function DaySettings({
  onClose,
  onSaved,
  onAuthLost,
}: {
  onClose: () => void;
  onSaved: () => void; // the dashboard's numbers may have changed
  onAuthLost: () => void;
}) {
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"" | "saving" | "saved">("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (res.status === 401) return onAuthLost();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body.error ?? "Couldn't load. Try again.");
      setData(body as Settings);
    } catch {
      setError("No connection.");
    }
  }, [onAuthLost]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once when the page opens
    void load();
  }, [load]);

  /** Shows the choice at once and saves it; put back if it couldn't be saved. */
  async function save(change: DaySettingsChange, next: Settings) {
    const before = data;
    setData(next);
    setStatus("saving");
    setError("");
    const failed = (message: string) => {
      setData(before);
      setStatus("");
      setError(message);
    };
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      if (res.status === 401) return onAuthLost();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return failed(body.error ?? "Couldn't save. Try again.");
      setData(body as Settings);
      setStatus("saved");
      onSaved();
    } catch {
      failed("No connection. Nothing was changed.");
    }
  }

  const busy = status === "saving";
  const period = data && periodContaining(data.today, data.startDay);

  return (
    <div className="absolute inset-0 z-30 overflow-y-auto overscroll-contain bg-background">
      <div className="sticky top-0 z-10 box-content flex h-14 items-center justify-between px-3 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back"
          className="glass hover-lift flex size-11 items-center justify-center rounded-full text-xl text-foreground/80 shadow-sm active:scale-110 motion-safe:transition-transform motion-safe:duration-200"
        >
          ‹
        </button>
        <span role="status" className="px-2 text-sm text-subtle">
          {busy ? "Saving…" : status === "saved" ? "✓ Saved" : ""}
        </span>
      </div>

      <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 pt-2 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <h1 className="text-[28px] leading-tight font-extrabold tracking-tight">
          Months &amp; credit cards
        </h1>

        {error && (
          <div className="rounded-xl border border-danger/40 px-4 py-3 text-sm text-danger">
            {error}
            {!data && (
              <>
                {" "}
                <button
                  className="hover-dim underline"
                  onClick={() => void load()}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}

        {!data && !error && (
          <div role="status" aria-label="Loading" className="flex flex-col gap-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        )}

        {data && period && (
          <>
            <Heading>Your month</Heading>
            <div className="rounded-[20px] border border-border bg-surface px-4 py-1.5">
              <DaySelect
                label="Starts on"
                value={data.startDay === "last" ? "last" : `${data.startDay}`}
                disabled={busy}
                options={[
                  ...DAYS.map((d): [string, string] => [`${d}`, `Day ${d}`]),
                  ["last", "Last day of the month"],
                ]}
                onPick={(v) => {
                  const startDay = v === "last" ? v : Number(v);
                  void save({ startDay }, { ...data, startDay });
                }}
              />
              <p className="border-t border-border py-3 text-sm text-subtle">
                {monthName(period.month)} is{" "}
                <span className="text-foreground">
                  {dayMonth(period.from)} – {dayMonth(period.to)}
                </span>
              </p>
            </div>
            <Hint>
              Pick your payday to have each month run from one salary to the
              next. Overview, budgets and forecasts follow it. Your entries
              don&apos;t change.
            </Hint>

            <Heading>Credit cards</Heading>
            <dl className="-mt-1 flex flex-col gap-1.5 px-1.5 text-sm leading-relaxed text-subtle">
              <div>
                <dt className="inline font-medium text-foreground">
                  Closing day (วันตัดรอบ / วันสรุปยอด)
                </dt>{" "}
                <dd className="inline">
                  decides which bill a purchase goes on. With day 21, something
                  bought on the 21st is on this bill; on the 22nd, on the next.
                </dd>
              </div>
              <div>
                <dt className="inline font-medium text-foreground">
                  Payment due (วันครบกำหนดชำระ)
                </dt>{" "}
                <dd className="inline">
                  is the last day to pay that bill. It doesn&apos;t change the
                  cycle, and you can leave it as &quot;Not set&quot;.
                </dd>
              </div>
            </dl>
            {data.cards.length === 0 ? (
              <div className="rounded-[20px] border border-border bg-surface px-4 py-3.5 text-sm text-subtle">
                No credit cards yet. Tell the chat about one, e.g. &quot;add my
                KTC card, last 4 digits 1234&quot;.
              </div>
            ) : (
              data.cards.map((c) => {
                const cycle = c.statementDay
                  ? cycleContaining(data.today, c.statementDay, c.dueDay)
                  : null;
                const set = (days: { statementDay?: number; dueDay?: number }) => {
                  const card = { ...c, ...days };
                  void save(
                    {
                      card: c.name,
                      statementDay: card.statementDay,
                      dueDay: card.dueDay,
                    },
                    {
                      ...data,
                      cards: data.cards.map((x) =>
                        x.name === c.name ? card : x,
                      ),
                    },
                  );
                };
                const options: [string, string][] = [
                  ["0", "Not set"],
                  ...DAYS.map((d): [string, string] => [
                    `${d}`,
                    d === 31 ? "Last day of the month" : `Day ${d}`,
                  ]),
                ];
                return (
                  <section
                    key={c.name}
                    aria-label={c.name}
                    className="rounded-[20px] border border-border bg-surface px-4 py-1.5"
                  >
                    <h3 className="truncate pt-2 pb-1 font-semibold">
                      {c.name}
                    </h3>
                    <DaySelect
                      label="Closing day"
                      value={`${c.statementDay}`}
                      disabled={busy}
                      options={options}
                      onPick={(v) => set({ statementDay: Number(v) })}
                    />
                    <div className="border-t border-border">
                      <DaySelect
                        label="Payment due"
                        value={`${c.dueDay}`}
                        disabled={busy}
                        options={options}
                        onPick={(v) => set({ dueDay: Number(v) })}
                      />
                    </div>
                    <p className="border-t border-border py-3 text-sm text-subtle">
                      {cycle ? (
                        <>
                          This cycle is{" "}
                          <span className="text-foreground">
                            {dayMonth(cycle.from)} – {dayMonth(cycle.to)}
                          </span>
                          {cycle.due && `, to pay by ${dayMonth(cycle.due)}`}
                        </>
                      ) : (
                        "Set the closing day to see this card's cycle on Overview."
                      )}
                    </p>
                  </section>
                );
              })
            )}
            <Hint>
              Both days are printed on the card&apos;s statement. They
              don&apos;t change your monthly spending: a purchase counts on the
              day you made it, and paying the bill doesn&apos;t count again. A
              payment made after the closing day lowers what&apos;s left to pay
              on the last bill.
            </Hint>
            <Hint>
              You can also just say it in the chat: &quot;เงินเดือนออกวันที่
              25&quot;, &quot;KTC closes on day 21, due day 5&quot;.
            </Hint>
          </>
        )}
      </div>
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="px-1.5 pt-1 text-[13px] font-semibold tracking-wide text-subtle uppercase">
      {children}
    </h2>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="-mt-1 px-1.5 text-xs leading-relaxed text-subtle">
      {children}
    </p>
  );
}

/** One row with the phone's own picker. */
function DaySelect({
  label,
  value,
  options,
  disabled,
  onPick,
}: {
  label: string;
  value: string;
  options: [value: string, label: string][];
  disabled: boolean;
  onPick: (value: string) => void;
}) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3">
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onPick(e.target.value)}
        className="min-h-11 min-w-0 cursor-pointer rounded-lg bg-transparent text-right text-base font-medium text-accent disabled:opacity-60"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v} className="bg-surface text-foreground">
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
