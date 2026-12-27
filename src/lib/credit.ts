// AI credit: shared by the server and the page (no secrets, no Node-only code here).
// Credit is in US dollars, the currency Claude bills in, so a reply costs exactly what Claude charged.
// The server keeps whole numbers of micro-dollars (millionths: $1 = 1,000,000) so tiny replies
// ($0.004 for a quick note) are counted exactly; the page gets dollars.

export type Plan = "prepaid" | "unlimited";

/** What the signed-in person sees about their own AI use (sent with the app's start-up data). */
export type CreditStatus = {
  admin: boolean;
  plan: Plan;
  left: number | null; // dollars left (prepaid), null = unlimited
  used: number; // dollars of AI used this month
  low: number; // "running low" below this many dollars
};

export type CreditSettings = {
  start: number; // micro-dollars a new prepaid person starts with
  warn: number; // micro-dollars: below this, "running low"
};

export const MICROS = 1_000_000;

export const DEFAULT_SETTINGS: CreditSettings = {
  start: 1_500_000, // $1.50
  warn: 500_000, // $0.50
};

export type HistoryEntry = {
  d: string; // YYYY-MM-DD (Bangkok)
  k: "start" | "topup" | "set" | "plan" | "invite" | "rename";
  a?: number; // micro-dollars: added (start/topup) or the new credit (set)
  was?: number; // micro-dollars before a "set"
  p?: Plan; // the new plan
};

/** One person on the People & AI credit page. */
export type PersonRow = {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  plan: Plan;
  left: number | null; // dollars, null = unlimited
  used: number; // dollars this month
  total: number; // dollars in total (since counting began)
  balance: number; // prepaid credit in dollars, kept while on Unlimited too
  history?: HistoryEntry[]; // newest first, the last 20 (owners have none)
  since?: string;
  seen: boolean; // has opened the app since being invited
};

/** What a reply was for: simple messages (Haiku), questions (Sonnet), photos, statements, chat summaries. */
export const COST_KINDS = [
  "simple",
  "question",
  "photo",
  "statement",
  "summary",
] as const;
export type CostKind = (typeof COST_KINDS)[number];

/** One month's AI use of one kind, everyone together. */
export type CostRow = { kind: CostKind; replies: number; usd: number };

export type PeopleData = {
  month: string; // YYYY-MM
  /** What the AI cost was for, most expensive first: this month and the one before. */
  costs?: { now: CostRow[]; last: CostRow[] };
  people: PersonRow[];
  settings: { start: number; warn: number }; // dollars
  /** Whose sheet keeps the record ("AI credit" tab), and how many records wait for it. */
  record?: { mine: boolean; keeper: string; waiting: number };
  /** Problems the owner should know about (e.g. Upstash not set up). */
  problem?: string;
};

export type PeopleAction =
  | { action: "invite"; email: string; name: string; plan: Plan }
  | { action: "topup"; id: string; amount: number } // dollars, may be negative
  | { action: "set"; id: string; amount: number } // dollars
  | { action: "plan"; id: string; plan: Plan }
  | { action: "rename"; id: string; name: string }
  | { action: "remove"; id: string }
  | { action: "settings"; start: number; warn: number } // dollars
  | { action: "keeper" }; // keep the record in my sheet from now on

/** Micro-dollars for one reply that cost `usd`: never 0 for a reply that cost something. */
export function microsFor(usd: number): number {
  if (!(usd > 0)) return 0;
  return Math.max(1, Math.round(usd * MICROS));
}

export const toDollars = (micros: number) => Math.round(micros) / MICROS;
export const toMicros = (dollars: number) => Math.round(dollars * MICROS);

/**
 * "$5", "$3.42", "−$0.18"; amounts under a cent keep three places ("$0.004") so a tiny
 * charge never shows as $0.00.
 */
export function formatDollars(dollars: number): string {
  const abs = Math.abs(dollars);
  const cents = Math.round(abs * 100);
  const text =
    abs > 0 && cents === 0
      ? abs.toFixed(3)
      : cents % 100 === 0
        ? (cents / 100).toLocaleString("en-US")
        : (cents / 100).toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });
  return `${dollars < 0 && text !== "0" ? "−" : ""}$${text}`;
}

/** The note shown instead of an AI reply when a prepaid person has no credit left. */
export function noCreditText(leftDollars: number, thai: boolean): string {
  const left = formatDollars(leftDollars);
  return thai
    ? `**เครดิต AI หมดแล้ว (เหลือ ${left})**\n\nโน้ตที่ตรงกับกฎที่บันทึกไว้ยังบันทึกได้ และหน้า Overview ยังใช้ได้ตามปกติ ถ้าจะถามหรือให้ AI ช่วย ขอให้คนที่เพิ่มคุณเข้าแอปเติมเครดิตให้นะ`
    : `**Your AI credit is used up (${left} left).**\n\nNotes that match your saved rules still save, and Overview still works. For questions and new kinds of notes, ask the person who added you to top up.`;
}

/** A clean email for comparing: trimmed, lower case. */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}
