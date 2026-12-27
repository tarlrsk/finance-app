// What the user is in the middle of, kept in the Memory tab so it survives however far back the chat
// history goes:
// - a list they go through one by one ("ไล่ทีละรายการ"); items can be skipped for later. One list at a time;
//   it ends when every item is done or skipped, when the user stops it, or after a week without use.
//   A review item settled anywhere else (another chat, an import, by hand in the sheet) counts as done.
// - "for now" instructions ("ข้ามของต้าไว้ก่อน"): followed until the user lifts them, the list they belong to
//   ends, or a week passes. Lasting instructions are a separate setting (instructions).
import { addDays } from "@/lib/finance/dates";
import {
  memoryValue,
  MAX_REVIEWS_IN_CONTEXT,
  reviewLine,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";

export const WORK_LIST_KEY = "work_list";
export const FOR_NOW_KEY = "for_now";
export const WORK_LIST_DAYS = 7;
export const MAX_WORK_LIST = 300;
export const MAX_FOR_NOW = 5;
const NEXT_SHOWN = 3;

export type WorkList = {
  title: string;
  ids: string[];
  done: string[];
  skipped: string[];
};
/** One "for now" instruction. list: it belongs to the open list and ends with it. */
export type ForNow = { text: string; added: string; list: boolean };
/** What the phone shows in the bar above the message box. */
export type WorkListStatus = {
  title: string | null; // null: no list, only "for now" notes
  done: number;
  total: number;
  skipped: number;
  notes: string[];
};

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const touched = (data: Snapshot, key: string) =>
  data.memory
    .find((m) => m.key.toLowerCase() === key)
    ?.updatedAt.slice(0, 10) ?? "";

const parse = (raw: string | undefined): unknown => {
  try {
    return raw?.trim() ? JSON.parse(raw) : undefined;
  } catch {
    return undefined; // edited by hand into something else: treat as nothing
  }
};

/** The list as saved, also when nothing is left to go through; undefined when there is none or it wasn't
 * touched for a week. */
export function savedListOf(
  data: Snapshot,
  today: string,
): WorkList | undefined {
  const v = parse(memoryValue(data, WORK_LIST_KEY)) as
    Partial<WorkList> | undefined;
  if (!v || typeof v.title !== "string") return undefined;
  const when = touched(data, WORK_LIST_KEY);
  if (when && when < addDays(today, -WORK_LIST_DAYS)) return undefined;
  const ids = strings(v.ids);
  const settled = new Set([
    ...strings(v.done),
    ...data.reviews.filter((r) => r.status === "resolved").map((r) => r.id),
  ]);
  const done = ids.filter((x) => settled.has(x));
  const skipped = strings(v.skipped).filter(
    (x) => ids.includes(x) && !done.includes(x),
  );
  return { title: v.title, ids, done, skipped };
}

/** The open list, or undefined when there is none, nothing is left in it, or it wasn't touched for a week. */
export function workListOf(
  data: Snapshot,
  today: string,
): WorkList | undefined {
  const list = savedListOf(data, today);
  return list && remaining(list).length ? list : undefined;
}

/** The "for now" instructions still in force. */
export function forNowOf(data: Snapshot, today: string): ForNow[] {
  const v = parse(memoryValue(data, FOR_NOW_KEY));
  if (!Array.isArray(v)) return [];
  const hasList = Boolean(workListOf(data, today));
  return v
    .filter(
      (n): n is ForNow =>
        typeof n?.text === "string" &&
        n.text.trim() !== "" &&
        typeof n.added === "string",
    )
    .filter((n) => n.added >= addDays(today, -WORK_LIST_DAYS))
    .filter((n) => !n.list || hasList)
    .map((n) => ({ text: n.text, added: n.added, list: Boolean(n.list) }));
}

export function statusOf(data: Snapshot, today: string): WorkListStatus | null {
  const list = workListOf(data, today);
  const notes = forNowOf(data, today).map((n) => n.text);
  if (!list && !notes.length) return null;
  return {
    title: list?.title ?? null,
    done: list?.done.length ?? 0,
    total: list?.ids.length ?? 0,
    skipped: list?.skipped.length ?? 0,
    notes,
  };
}

export const remaining = (list: WorkList) =>
  list.ids.filter(
    (id) => !list.done.includes(id) && !list.skipped.includes(id),
  );

/** One item as the AI sees it: a transaction or a review item, with what it says now. */
export function itemLine(data: Snapshot, id: string): string {
  const t = data.transactions.find((x) => x.id === id);
  if (t) return txLine(t);
  const r = data.reviews.find((x) => x.id === id);
  if (r)
    return `${reviewLine(r)}${r.status === "resolved" ? " (settled)" : ""}`;
  return `- ${id}: (no longer in the sheet)`;
}

const txLine = (t: Transaction) =>
  `- ${t.id}: ${t.date} ${t.type === "income" ? "+" : ""}฿${t.amount} ${t.merchant || t.description || "(no name)"}` +
  ` [${t.category}${t.subcategory ? ` > ${t.subcategory}` : ""}] (${t.account})` +
  `${t.note ? ` note: ${t.note}` : ""}${t.description && t.merchant ? ` printed: "${t.description}"` : ""}` +
  `${t.status === "void" ? " (void)" : ""}`;

export const nextLines = (data: Snapshot, list: WorkList) =>
  remaining(list)
    .slice(0, NEXT_SHOWN)
    .map((id) => itemLine(data, id));

const progressOf = (list: WorkList) =>
  `${list.done.length} of ${list.ids.length} done${list.skipped.length ? `, ${list.skipped.length} skipped for later` : ""}`;
export { progressOf };

/** The context section, or '' when nothing is going on. */
export function describeWorkList(data: Snapshot, today: string): string {
  const list = workListOf(data, today);
  const notes = forNowOf(data, today);
  const lines: string[] = [];
  if (notes.length)
    lines.push(
      `For now (the user's instructions for this stretch: follow them; for_now "remove" when they lift one):\n${notes
        .map(
          (n, i) =>
            `${i + 1}. ${n.text} (since ${n.added}${n.list ? ", until the list ends" : ""})`,
        )
        .join("\n")}`,
    );
  if (list)
    lines.push(
      [
        `Going through one by one (work_list): "${list.title}": ${progressOf(list)}. Next:`,
        ...nextLines(data, list),
        'One item at a time unless they ask for more. When one is settled, call work_list "done" with its id. After a side question, answer it, then offer to go on with the next one.',
      ].join("\n"),
    );
  return lines.join("\n\n");
}

/** Ids skipped for later in the open list (marked in the To review list). */
export const skippedIds = (data: Snapshot, today: string) =>
  new Set(workListOf(data, today)?.skipped ?? []);

/** The open review items as the AI sees them: the oldest first, with a text only those that contain it. */
export function openReviews(data: Snapshot, today: string, text = "") {
  const skipped = skippedIds(data, today);
  const k = text.trim().toLowerCase();
  const found = data.reviews.filter(
    (r) =>
      r.status === "open" &&
      (!k || `${r.id} ${reviewLine(r)}`.toLowerCase().includes(k)),
  );
  return {
    total: found.length,
    lines: found
      .slice(0, MAX_REVIEWS_IN_CONTEXT)
      .map(
        (r) =>
          `${reviewLine(r)}${skipped.has(r.id) ? " (skipped for now)" : ""}`,
      ),
  };
}

export const serialize = (list: WorkList) => JSON.stringify(list);
export const serializeNotes = (notes: ForNow[]) =>
  notes.length ? JSON.stringify(notes) : "";
