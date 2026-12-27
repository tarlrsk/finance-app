// Quick-note parsing and model routing, in plain code (no AI).
import { addDays } from "@/lib/finance/dates";
import type { Rule } from "@/lib/finance/model";

const AMOUNT =
  /(?:฿\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:บาท|บ\.|baht|thb|฿))?(?![\d.,])/gi;

// Longest first, so "เมื่อวานซืน" wins over "เมื่อวาน".
const DATE_WORDS: [RegExp, number][] = [
  [/เมื่อวานซืน/, -2],
  [/เมื่อวานนี้|เมื่อวาน|\byesterday\b/i, -1],
  [/วันนี้|\btoday\b/i, 0],
];

export type QuickNote = { label: string; amount: number; date: string };

/**
 * Reads a simple note like "ข้าว 60", "grab 120 เมื่อวาน" or "กาแฟ ฿45.50".
 * Returns null unless the note is exactly: a short label + one amount (+ optional date word).
 */
export function parseQuickNote(text: string, today: string): QuickNote | null {
  let rest = text.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!rest || rest.length > 60) return null;

  const amounts = [...rest.matchAll(AMOUNT)];
  if (amounts.length !== 1) return null;
  const m = amounts[0];
  const amount = Number(m[1].replace(/,/g, "") + (m[2] ? `.${m[2]}` : ""));
  if (!(amount > 0) || amount >= 10_000_000) return null;
  rest = (
    rest.slice(0, m.index) +
    " " +
    rest.slice(m.index! + m[0].length)
  ).trim();

  let offset = 0;
  for (const [re, days] of DATE_WORDS) {
    if (re.test(rest)) {
      offset = days;
      rest = rest.replace(new RegExp(re.source, re.flags + "g"), " ");
      break;
    }
  }
  const label = rest.replace(/\s+/g, " ").trim();
  if (!label || label.length > 40 || /\d/.test(label)) return null;
  return { label, amount, date: addDays(today, offset) };
}

export function normalizeLabel(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

/** A rule (not turned off) whose pattern is exactly this label (any match type). Used to log notes without AI. */
export function findExactRule(label: string, rules: Rule[]): Rule | undefined {
  const key = normalizeLabel(label);
  return rules.find((r) => !r.off && normalizeLabel(r.pattern) === key);
}

/** The rule that matches a description: exact rules first, then the longest "contains" pattern. */
export function findMatchingRule(
  text: string,
  rules: Rule[],
): Rule | undefined {
  const exact = findExactRule(text, rules);
  if (exact) return exact;
  const t = normalizeLabel(text);
  return rules
    .filter(
      (r) =>
        !r.off &&
        r.match === "contains" &&
        normalizeLabel(r.pattern) &&
        t.includes(normalizeLabel(r.pattern)),
    )
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
}

const QUESTION =
  /[?？]|เท่าไหร่|เท่าไร|ไหม|มั้ย|หรือเปล่า|ยังไง|อย่างไร|ทำไม|ควร|ช่วย|สรุป|วิเคราะห์|แนะนำ|พยากรณ์|คาดการณ์|\b(how|what|why|when|which|should|could|summar\w*|advice|analy[sz]e|compare|forecast|afford)\b/i;
const HAS_AMOUNT = /\d/;

export type Route = "haiku" | "sonnet";

// Thai questions often have no "?": also look for question words.
const ASKS = /[?？]|ไหน|อะไร|ไหม|มั้ย|หรือเปล่า|หรือไม่|\b(which|what)\b/i;

/** Whether the app's reply asked the user something (so a short next message is an answer). */
export function asksSomething(reply: string): boolean {
  return ASKS.test(reply);
}

// "ช่วยจดข้าว 60": asking to write something down isn't asking for help or advice.
const WRITE_DOWN = /ช่วย\s*(?=จด|บันทึก|ลงรายการ|ลงบันทึก)/g;

// A message that is nothing but thanks or an OK ("ขอบคุณครับ", "ok thanks!").
const POLITE =
  /^(?:(?:ขอบคุณ|ขอบใจ|โอเค|เยี่ยม|รับทราบ|มาก|ครับ|ค่ะ|คะ|คับ|จ้า|จ้ะ|นะ|ๆ|5{3,}|ok|okay|thanks|thank you|thx|great|nice|got it|cool|so much|very much)[\s!.,~\p{Extended_Pictographic}\uFE0F]*)+$/iu;

// "เดือนนี้ใช้ไปเท่าไหร่", "how much did I spend on food?": one number about past spending, which code adds up.
const HOW_MUCH = /เท่าไหร่|เท่าไร|กี่บาท|\bhow much\b/i;
const SPENT = /ใช้(?:เงิน)?ไป|ใช้จ่ายไป|จ่ายไป|หมดไป|\bspen[dt]\b/i;
// Anything that asks for more than that number: advice, reasons, comparing, what is possible or still to come.
const MORE_THAN_A_NUMBER =
  /ควร|ทำไม|เพราะ|ยังไง|อย่างไร|ไหม|มั้ย|หรือ|ช่วย|แนะนำ|วิเคราะห์|สรุป|เทียบ|กว่า|เฉลี่ย|ปกติ|เหลือ|ได้|ต้อง|จะ|หน้า|ถ้า|ประหยัด|เก็บ|ออม|ลด|งบ|แผน|\b(?:should|would|could|can|will|why|if|more|less|than|compare|versus|vs|average|usual|normal|left|need|must|next|save|saving|cut|budget|plan|afford|advice)\b/i;

/** Only a short question for one number about past spending; when in doubt, no. */
export const isLookup = (text: string): boolean =>
  text.length <= 60 &&
  HOW_MUCH.test(text) &&
  SPENT.test(text) &&
  !MORE_THAN_A_NUMBER.test(text);

/**
 * Quick notes, simple lookups, thanks and short replies to the app's own questions go to Haiku (fast, cheap);
 * questions, advice and anything longer go to Sonnet.
 */
export function routeMessage(text: string, previousAssistant?: string): Route {
  const t = text.trim().replace(WRITE_DOWN, "");
  if (t.length <= 60 && POLITE.test(t)) return "haiku";
  if (isLookup(t)) return "haiku";
  if (QUESTION.test(t)) return "sonnet";
  if (HAS_AMOUNT.test(t) && t.length <= 80) return "haiku";
  if (previousAssistant && asksSomething(previousAssistant) && t.length <= 60)
    return "haiku";
  return "sonnet";
}
