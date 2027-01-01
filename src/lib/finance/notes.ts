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

// Simple lookups: the answer is already in the sheet and code adds it up, so Haiku only has to say it. Each
// kind has its own pattern; what fits none of them stays on Sonnet.
const HOW_MUCH = /เท่าไหร่|เท่าไร|กี่บาท|\bhow much\b/i;
const SPENT = /ใช้(?:เงิน)?ไป|ใช้จ่ายไป|จ่ายไป|หมดไป|\bspen[dt]\b/i;
// A time that has begun. Needed where the words alone could ask for a price outside ("ค่าตั๋วไปญี่ปุ่นเท่าไหร่").
const ENDED =
  /เมื่อวาน|(?:เดือน|อาทิตย์|สัปดาห์|ปี)(?:ที่แล้ว|ที่แล่ว|ก่อน|ที่ผ่านมา)|\byesterday\b|\blast (?:week|month|year)\b/i;
const SO_FAR =
  /วันนี้|(?:เดือน|อาทิตย์|สัปดาห์|ปี)นี้|\btoday\b|\bthis (?:week|month|year)\b/i;
const MONEY =
  /ค่า|รายรับ|รายได้|รายจ่าย|เงินเดือน|เงินเข้า|\b(?:income|earn(?:ed)?|salary|expenses)\b/i;
// "เมื่อวานใช้อะไรไปบ้าง", "ซื้อกาแฟกี่ครั้ง", "what did I buy yesterday"
const WHAT_ON =
  /(?:ใช้|ซื้อ|จ่าย|กิน).*(?:อะไร|กี่ครั้ง|กี่รอบ)|\bwhat did i (?:buy|spend|pay)\b|\bhow many times did i\b/i;
// "จ่ายค่าเน็ตหรือยัง", "เงินเดือนเข้ายัง", "did I pay the internet"
const DONE_YET =
  /(?:จ่าย|เข้า|โอน|คืน).*(?:ยัง|แล้ว(?:ไหม|มั้ย|หรือเปล่า|รึเปล่า))\s*(?:ครับ|คับ|ค่ะ|คะ|อ่ะ|นะ)?\s*\??$|^(?:did i (?:already )?pay|have i paid|has my salary)\b/i;
// "ใครติดเงินอยู่บ้าง", "who owes me"
const WHO_OWES =
  /ใคร.*(?:ติด|ค้าง|ยืม)|(?:ติด|ค้าง|ยืม)(?:เงิน)?ใคร|\bwho owes me\b|\bwho do i owe\b/i;
const LEFT = /เหลือ|\bleft\b/i;
const BUDGET = /งบ|\bbudget\b/i;
// Advice, reasons, comparing, what is possible or still to come: never a lookup.
const NEEDS_THOUGHT =
  /ควร|ทำไม|เพราะ|ยังไง|อย่างไร|หรือ|ช่วย|แนะนำ|วิเคราะห์|สรุป|เทียบ|กว่า|เฉลี่ย|ปกติ|ได้|ต้อง|จะ|หน้า|ถ้า|ประหยัด|เก็บ|ออม(?!ทรัพย์)|ลด|แผน|ตั้ง|พอ|ดีไหม|ดีมั้ย|ไหว|\b(?:should|would|could|can|will|why|if|more|less|than|compare|versus|vs|average|usual|normal|need|must|next|save|saving|cut|plan|afford|advice|enough|set)\b/i;

/** Only a short, plain question about what is already in the sheet; when in doubt, no. */
export function isLookup(text: string): boolean {
  if (text.length > 60) return false;
  // "หรือยัง", "หรือเปล่า" only end a yes/no question: not "this or that".
  const plain = text.replace(/(?:หรือ|รึ)(?=ยัง(?!ไง)|เปล่า)/g, "");
  if (NEEDS_THOUGHT.test(plain)) return false;
  const left = LEFT.test(text);
  // What is left: in a budget, or of a time that is over. Of this month, it depends on what is still to come.
  if (left || BUDGET.test(text))
    return left && (BUDGET.test(text) || ENDED.test(text));
  if (HOW_MUCH.test(text) && SPENT.test(text)) return true;
  if (WHO_OWES.test(text) || DONE_YET.test(text)) return true;
  return (
    (ENDED.test(text) || SO_FAR.test(text)) &&
    (WHAT_ON.test(text) || (HOW_MUCH.test(text) && MONEY.test(text)))
  );
}

// Surely more than a lookup, whatever else the message says.
const HARD =
  /ควร|ทำไม|ยังไง|อย่างไร|แนะนำ|วิเคราะห์|วางแผน|เทียบ|พยากรณ์|คาดการณ์|\b(?:why|should|advice|analy[sz]e|compare|forecast|afford|plan)\b/i;
// An amount in a message that may not be a note: a wish, or a question word spelled another way.
const MAYBE_NOT_A_NOTE =
  /อยาก|ไง|ดีมั|ดีป่ะ|ดี\s*(?:ครับ|คับ|ค่ะ|คะ|อ่ะ)?$|มัย|มั๊ย|ไม๊|ป่าว|ป่ะ|เท่าไ|เท่าร|กี่|\b(?:want|can i|is it)\b/i;
const LONG = 200;

/**
 * The model for a message whose words make it clear: quick notes, simple lookups, thanks and short replies to the
 * app's own questions go to Haiku (fast, cheap); advice and anything long go to Sonnet. Undefined when the words
 * don't tell (typos, unusual wording): then Haiku is asked (triage.ts).
 */
export function clearRoute(
  text: string,
  previousAssistant?: string,
): Route | undefined {
  const t = text.trim().replace(WRITE_DOWN, "");
  if (t.length <= 60 && POLITE.test(t)) return "haiku";
  if (isLookup(t)) return "haiku";
  if (HARD.test(t) || t.length > LONG) return "sonnet";
  if (QUESTION.test(t)) return undefined;
  if (HAS_AMOUNT.test(t) && t.length <= 80)
    return MAYBE_NOT_A_NOTE.test(t) ? undefined : "haiku";
  if (previousAssistant && asksSomething(previousAssistant) && t.length <= 60)
    return "haiku";
  return undefined;
}
