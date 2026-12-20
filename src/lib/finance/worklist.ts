// A list the user is going through one by one ("ไล่ทีละรายการ"), kept in the Memory tab so it survives
// however far back the chat history goes. One list at a time; it ends when every item is done, when the
// user stops it, or after a week without use.
import { addDays } from "@/lib/finance/dates";
import {
  memoryValue,
  reviewLine,
  type Snapshot,
  type Transaction,
} from "@/lib/finance/model";

export const WORK_LIST_KEY = "work_list";
export const WORK_LIST_DAYS = 7;
export const MAX_WORK_LIST = 300;
const NEXT_SHOWN = 3;

export type WorkList = { title: string; ids: string[]; done: string[] };
/** What the phone shows in the bar above the message box. */
export type WorkListStatus = { title: string; done: number; total: number };

/** The open list, or undefined when there is none, it is finished, or it wasn't touched for a week. */
export function workListOf(
  data: Snapshot,
  today: string,
): WorkList | undefined {
  const raw = memoryValue(data, WORK_LIST_KEY)?.trim();
  if (!raw) return undefined;
  const entry = data.memory.find((m) => m.key.toLowerCase() === WORK_LIST_KEY);
  if (entry && entry.updatedAt.slice(0, 10) < addDays(today, -WORK_LIST_DAYS))
    return undefined;
  try {
    const v = JSON.parse(raw) as Partial<WorkList>;
    if (
      typeof v.title !== "string" ||
      !Array.isArray(v.ids) ||
      !Array.isArray(v.done)
    )
      return undefined;
    const ids = v.ids.filter((x): x is string => typeof x === "string");
    const done = v.done.filter(
      (x): x is string => typeof x === "string" && ids.includes(x),
    );
    if (!ids.length || done.length >= ids.length) return undefined;
    return { title: v.title, ids, done };
  } catch {
    return undefined; // edited by hand into something else: treat as no list
  }
}

export const statusOf = (list: WorkList | undefined): WorkListStatus | null =>
  list
    ? { title: list.title, done: list.done.length, total: list.ids.length }
    : null;

export const remaining = (list: WorkList) =>
  list.ids.filter((id) => !list.done.includes(id));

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

/** The context section, or '' when there is no open list. */
export function describeWorkList(data: Snapshot, today: string): string {
  const list = workListOf(data, today);
  if (!list) return "";
  return [
    `Going through one by one (work_list): "${list.title}": ${list.done.length} of ${list.ids.length} done. Next:`,
    ...nextLines(data, list),
    'One item at a time unless they ask for more. When one is settled, call work_list "done" with its id. After a side question, answer it, then offer to go on with the next one.',
  ].join("\n");
}

export const serialize = (list: WorkList) => JSON.stringify(list);
