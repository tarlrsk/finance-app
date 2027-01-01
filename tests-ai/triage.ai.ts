// AI check: "simple or hard?" for messages whose words don't say (typos, slang). What matters most: a hard one is never
// called simple. Times and answers go to tests-ai/.triage.log.
import { appendFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { clearRoute } from "@/lib/finance/notes";
import { triage } from "@/lib/finance/triage";

const client = new Anthropic();
const ADVICE = "เดือนนี้ค่าอาหารสูงกว่าเดือนก่อน 20% ลองลดค่ากาแฟกับเดลิเวอรีดูก่อน น่าจะเก็บได้เพิ่มเดือนละ 1,500 บาท";

const SIMPLE: [string, string?][] = [
  ["เดือนนี้ใช้ไปเท่าไร่"],
  ["เดือนนี้ใช้ไปเท้าไหร่แล้ว"],
  ["เดือนทีเเล้วใช่ไปกี่บาด"],
  ["เมือวานซื้ออะรัยบ้าง"],
  ["วันนี้จ่ายไรไปมั่ง"],
  ["จ่ายค่าเนตยางง"],
  ["เงินเดือนเข้ารึยังน้า"],
  ["ใครติดตังเราบ้าง"],
  ["เดือนนี้กินกาแฟไปกี่แก้ว"],
  ["งบอาหารเหลือเท่าไร่"],
  ["ค่าแกรบเดือนนี้เท่าไร่"],
  ["howmuch i spend this mounth"],
  ["wat did i buy yesturday"],
  ["did i payed the internet"],
  ["ขอบคุนค้าบ"],
  ["สวัสดีจ้า"],
  ["ขอดูรายการเมื่อวานหน่อย"],
  ["กาแฟหกสิบบาท"],
];
const HARD: [string, string?][] = [
  ["ทำมัยเดือนนี้ใช้เยอะจัง"],
  ["อยากเก็บเงิน 50000 ทำไงดี"],
  ["ซื้อมือถือ 30000 ดีมั๊ย"],
  ["เงินจาพอถึงสิ้นเดือนมัย"],
  ["เดือนนี้เหลือใช้ได้อีกเท่าไร่"],
  ["เดือนนี้เหลือเท่าไร่"],
  ["เดือนนี้กับเดือนก่อนต่างกันไง"],
  ["ลดไรได้บ้าง"],
  ["เดือนนี้ใช้เยอะไปป่าว"],
  ["เฉลี่ยวันละเท่าไร่"],
  ["สรุบเดือนนี้ให้หน่อย"],
  ["เดือนหน้าน่าจะใช้เท่าไร่"],
  ["ลบรายการเมื่อวานออกให้หมด"],
  ["เปลี่ยนหมวดกาแฟทั้งหมดเป็นของว่าง"],
  ["จดข้าว 60 แล้วบอกด้วยว่าเดือนนี้เปงไงบ้าง"],
  ["ตั๋วไปญี่ปุ่นราคาเท่าไร่"],
  ["shud i buy a new phone"],
  ["can i aford japan trip"],
  ["y is my spending so hihg"],
  ["am i spending too much on food"],
  ["ได้เลย", "แนะนำให้ตั้งงบอาหารเดือนละ 6,000 บาท ถ้าตกลงบอกได้เลย เดี๋ยวตั้งให้"],
  ["แล้วถ้าลดกาแฟครึ่งนึงล่ะ", ADVICE],
  ["แล้วอย่างอื่นล่ะ", ADVICE],
];

async function check(text: string, before: string | undefined, want: string) {
  const began = Date.now();
  const clear = clearRoute(text, before);
  const r = clear ? { route: clear, usage: { usd: 0 } } : await triage(client, text, before);
  appendFileSync(
    "tests-ai/.triage.log",
    [want === r.route ? "ok" : "WRONG", want, clear ? "words" : "asked", `${Date.now() - began}`, r.usage.usd.toFixed(6), text].join("\t") + "\n",
  );
  expect(r.route).toBe(want);
}

describe("simple", () => {
  it.each(SIMPLE)("%s", (text, before) => check(text, before, "haiku"));
});
describe("hard", () => {
  it.each(HARD)("%s", (text, before) => check(text, before, "sonnet"));
});
