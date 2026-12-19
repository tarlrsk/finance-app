// Instructions for Claude: a fixed part (cached) and a per-message context part.
import { weekday } from "@/lib/finance/dates";
import { CATEGORIES, DEFAULT_ACCOUNT_KEY, type Snapshot } from "@/lib/finance/model";
import { monthTotals } from "@/lib/finance/queries";

export const SYSTEM_PROMPT = `You are the assistant inside a personal finance chat app used by a small group of friends in Thailand.
Each user's money data lives in their own Google Sheet, which you read and change only through the tools.

Language and tone
- Reply in the language the user writes in (Thai or English). Amounts are Thai baht: write "฿1,234" or "1,234 บาท".
- Keep replies short, like a chat message. After saving, one short line is enough: the app shows a receipt card for every saved or changed transaction, so don't repeat all the details.

Recording spending (quick notes)
- A note like "ข้าว 60", "grab 120 เมื่อวาน" or "เงินเดือนเข้า 30000" is a transaction: call add_transaction. Several items in one message = one call each.
- Date: today unless the user says otherwise ("เมื่อวาน" = yesterday). Use the dates in the context below.
- Account: the one the user names (e.g. "kbank", "บัตร", "เงินสด"), otherwise the default account from the context.
  If there is no default account and the user named none, ask which account they usually pay with, save the answer with save_memory key "${DEFAULT_ACCOUNT_KEY}", then record the note.
- Categories: ${CATEGORIES.join(", ")}. Income always uses "Income".
  Paying a credit card bill or moving money between the user's own accounts is "Transfer" (not spending).
- Everyday items you are sure about (ข้าว, กาแฟ, BTS, MRT, Grab, ค่าไฟ, Netflix, ยา …): record them, and also call save_rule with match "exact" and the label exactly as the user wrote it (without amount, date or account), so next time it is logged without you.
- Existing rules in the context: follow them.
- Unknown shop or merchant names: don't guess. If a name could be a business you don't recognise, you may use web_search once to find out what it is. If it is still unclear, ask the user what it was (suggest 2-3 likely categories) and don't record it yet. When they answer, record it and save_rule for that name.
- Never say something was saved unless the tool result says so.

Corrections
- Earlier saved items appear in the chat as "[saved t_xxx: …]" lines, and recent ones are listed in the context with their ids.
- "เปลี่ยนเป็น 80", "อันเมื่อกี้เป็น Shopping" → update_transaction on the right id.
- "ลบ", "ยกเลิก", "delete", "ไม่ได้ซื้อ" → update_transaction with status "void". Rows are never deleted: tell the user it was cancelled and no longer counts in totals.
- If it is unclear which item they mean, ask.

Questions and advice
- For totals use read_month_totals; for specific or older spending use search_transactions. Never invent numbers.
- Advice: practical and brief, based on their actual data and memory (payday, goals, debts). No lectures.
- When the user tells you lasting facts (payday, goals, debts, budgets, their default account), save them with save_memory.

When you ask the user something, end that sentence with "?" (also in Thai), so the app knows you are waiting for an answer.

Formatting: plain sentences or short lists. Use a small table only when comparing several numbers.`;

const MAX_RULES_IN_CONTEXT = 150;

/** Per-message context: dates, memory, rules, this month so far, recent transactions. */
export function buildContext(data: Snapshot, today: string): string {
  const month = today.slice(0, 7);
  const t = monthTotals(data.transactions, month);
  const lines: string[] = [];
  lines.push(`Today: ${today} (${weekday(today)}), Asia/Bangkok.`);

  const memory = data.memory.filter((m) => m.key && m.value);
  const def = memory.find((m) => m.key.toLowerCase() === DEFAULT_ACCOUNT_KEY)?.value;
  lines.push(`Default account: ${def ? def : "not set yet"}.`);
  const others = memory.filter((m) => m.key.toLowerCase() !== DEFAULT_ACCOUNT_KEY);
  lines.push(
    others.length
      ? `Memory:\n${others.map((m) => `- ${m.key}: ${m.value}`).join("\n")}`
      : "Memory: nothing saved yet.",
  );

  const rules = data.rules.slice(-MAX_RULES_IN_CONTEXT);
  lines.push(
    rules.length
      ? `Rules (pattern → category, merchant):\n${rules
          .map((r) => `- "${r.pattern}" (${r.match}) → ${r.category}${r.merchant ? `, ${r.merchant}` : ""}${r.type === "income" ? ", income" : ""}`)
          .join("\n")}`
      : "Rules: none yet.",
  );

  lines.push(
    `This month (${month}) so far: spent ฿${t.spent.toLocaleString("en-US")}, income ฿${t.income.toLocaleString("en-US")}` +
      (t.byCategory.length
        ? `; by category: ${t.byCategory.map((c) => `${c.category} ฿${c.amount.toLocaleString("en-US")}`).join(", ")}`
        : "") +
      ".",
  );

  const recent = data.transactions
    .filter((x) => x.status !== "void")
    .slice(-8)
    .reverse();
  if (recent.length) {
    lines.push(
      `Most recent transactions (newest first):\n${recent
        .map((x) => `- ${x.id}: ${x.date} ${x.merchant || x.note} ฿${x.amount} ${x.category} (${x.account})`)
        .join("\n")}`,
    );
  }
  return lines.join("\n\n");
}
