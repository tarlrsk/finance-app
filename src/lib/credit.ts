// AI credit: shared by the server and the page (no secrets, no Node-only code here).
// Money is kept in satang (1/100 baht) as whole numbers on the server; the page gets baht.

export type Plan = "prepaid" | "unlimited";

/** What the signed-in person sees about their own AI use (sent with the app's start-up data). */
export type CreditStatus = {
  admin: boolean;
  plan: Plan;
  left: number | null; // baht left (prepaid), null = unlimited
  used: number; // baht of AI used this month
  low: number; // "running low" below this many baht
};

export type CreditSettings = {
  rate: number; // baht charged per US dollar of AI
  start: number; // satang a new prepaid person starts with
  warn: number; // satang: below this, "running low"
};

export const DEFAULT_SETTINGS: CreditSettings = {
  rate: 36,
  start: 5000,
  warn: 2000,
};

export type HistoryEntry = {
  d: string; // YYYY-MM-DD (Bangkok)
  k: "start" | "topup" | "set" | "plan" | "invite" | "rename";
  a?: number; // satang: added (start/topup) or the new credit (set)
  was?: number; // satang before a "set"
  p?: Plan; // the new plan
};

/** One person on the People & AI credit page. */
export type PersonRow = {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  plan: Plan;
  left: number | null; // baht, null = unlimited
  used: number; // baht this month
  since?: string;
  seen: boolean; // has opened the app since being invited
};

export type PeopleData = {
  month: string; // YYYY-MM
  people: PersonRow[];
  settings: { rate: number; start: number; warn: number }; // baht (rate: baht per $1)
  /** Problems the owner should know about (e.g. Upstash not set up). */
  problem?: string;
};

export type PeopleAction =
  | { action: "invite"; email: string; name: string; plan: Plan }
  | { action: "topup"; id: string; amount: number } // baht, may be negative
  | { action: "set"; id: string; amount: number } // baht
  | { action: "plan"; id: string; plan: Plan }
  | { action: "rename"; id: string; name: string }
  | { action: "remove"; id: string }
  | { action: "settings"; rate: number; start: number; warn: number }; // baht

/** Satang for one reply that cost `usd` dollars: rounded, and never 0 for a reply that cost something. */
export function satangFor(usd: number, rate: number): number {
  if (!(usd > 0)) return 0;
  return Math.max(1, Math.round(usd * rate * 100));
}

export const toBaht = (satang: number) => Math.round(satang) / 100;
export const toSatang = (baht: number) => Math.round(baht * 100);

/** "฿132", "฿4.50", "−฿6". Whole baht when there are no satang. */
export function formatBaht(baht: number): string {
  const abs = Math.abs(baht);
  const text = Number.isInteger(Math.round(abs * 100) / 100)
    ? abs.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : abs.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
  return `${baht < 0 ? "−" : ""}฿${text}`;
}

/** The note shown instead of an AI reply when a prepaid person has no credit left. */
export function noCreditText(leftBaht: number, thai: boolean): string {
  const left = formatBaht(leftBaht);
  return thai
    ? `**เครดิต AI หมดแล้ว (เหลือ ${left})**\n\nโน้ตที่ตรงกับกฎที่บันทึกไว้ยังบันทึกได้ และหน้า Overview ยังใช้ได้ตามปกติ ถ้าจะถามหรือให้ AI ช่วย ขอให้คนที่ชวนคุณเติมเครดิตให้นะ`
    : `**Your AI credit is used up (${left} left).**\n\nNotes that match your saved rules still save, and Overview still works. For questions and new kinds of notes, ask the person who invited you to top up.`;
}

/** A clean email for comparing: trimmed, lower case. */
export function normalEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}
