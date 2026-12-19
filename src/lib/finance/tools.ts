// The tools Claude can call. Every input is validated here before it touches the data.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { addDays, isIsoDate } from "@/lib/finance/dates";
import { CATEGORIES, DEFAULT_ACCOUNT_KEY } from "@/lib/finance/model";
import { monthTotals, searchTransactions } from "@/lib/finance/queries";
import type { Session } from "@/lib/finance/session";

type Tool = Anthropic.Beta.BetaTool;

const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const str = { type: "string" };
const num = { type: "number" };
const categoryEnum = { type: "string", enum: [...CATEGORIES] };
const typeEnum = { type: "string", enum: ["expense", "income"] };

function tool(name: string, description: string, properties: Record<string, object>): Tool {
  return {
    name,
    description,
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

export const TOOLS: Tool[] = [
  tool(
    "add_transaction",
    "Record one expense or income in the user's sheet. Use for quick notes like 'ข้าว 60'. One call per item.",
    {
      date: { ...str, description: "YYYY-MM-DD (Bangkok). Today unless the user said otherwise." },
      amount: { ...num, description: "Positive amount in THB." },
      type: typeEnum,
      category: categoryEnum,
      merchant: { ...str, description: "Shop or payee as the user wrote it, or '' if none." },
      note: { ...str, description: "What it was, short (e.g. 'ข้าวมันไก่'), or ''." },
      account: { ...str, description: "Account or payment method. The default account unless the user named another." },
    },
  ),
  tool(
    "update_transaction",
    "Change a saved transaction by its id (from '[saved t_…]' lines or search results). To cancel or 'delete' one, set status to 'void': rows are never deleted. Pass null for fields that don't change.",
    {
      id: str,
      date: nullable(str),
      amount: nullable(num),
      type: nullable(typeEnum),
      category: nullable(categoryEnum),
      merchant: nullable(str),
      note: nullable(str),
      account: nullable(str),
      status: nullable({ type: "string", enum: ["active", "void"] }),
    },
  ),
  tool("read_month_totals", "Totals for one month: spent (excluding transfers), income, and spending by category.", {
    month: { ...str, description: "YYYY-MM" },
  }),
  tool(
    "search_transactions",
    "Find saved transactions (newest first). Use for questions about older or specific spending. Pass null for unused filters.",
    {
      text: nullable({ ...str, description: "Matches merchant, note, category or account." }),
      from: nullable({ ...str, description: "YYYY-MM-DD inclusive" }),
      to: nullable({ ...str, description: "YYYY-MM-DD inclusive" }),
      category: nullable(categoryEnum),
      min_amount: nullable(num),
      max_amount: nullable(num),
      include_void: nullable({ type: "boolean" }),
      limit: nullable({ type: "integer", description: "1-50, default 20" }),
    },
  ),
  tool(
    "save_rule",
    "Remember how to categorize a word or merchant, so the same note is logged instantly next time. 'exact' = the whole note label equals the pattern (e.g. 'ข้าว'); 'contains' = the pattern appears inside a longer description (e.g. 'GRAB' in bank statements).",
    {
      pattern: { ...str, description: "The label as the user writes it, without amount, date or account." },
      match: { type: "string", enum: ["exact", "contains"] },
      category: categoryEnum,
      merchant: { ...str, description: "Clean merchant name, or ''." },
      type: typeEnum,
    },
  ),
  tool(
    "save_memory",
    `Remember a fact about the user's finances in their Memory tab: '${DEFAULT_ACCOUNT_KEY}', 'payday', goals, debts, budgets. Overwrites the same key.`,
    {
      key: { ...str, description: `Short snake_case key, e.g. '${DEFAULT_ACCOUNT_KEY}', 'payday', 'goal_trip_japan'.` },
      value: str,
    },
  ),
];

export const WEB_SEARCH_TOOL: Anthropic.Beta.BetaWebSearchTool20260318 = {
  type: "web_search_20260318",
  name: "web_search",
  max_uses: 1,
  // Country "TH" is not accepted by the web search tool; the prompt already says the user is in Thailand.
  user_location: { type: "approximate", timezone: "Asia/Bangkok" },
};

// --- validation -------------------------------------------------------------

const isoDate = z.string().refine(isIsoDate, "must be a real date as YYYY-MM-DD");
const amount = z.number().positive().max(10_000_000);
const category = z.enum(CATEGORIES);
const txType = z.enum(["expense", "income"]);

const schemas = {
  add_transaction: z.object({
    date: isoDate,
    amount,
    type: txType,
    category,
    merchant: z.string().max(100),
    note: z.string().max(200),
    account: z.string().max(60),
  }),
  update_transaction: z.object({
    id: z.string().min(1),
    date: isoDate.nullable(),
    amount: amount.nullable(),
    type: txType.nullable(),
    category: category.nullable(),
    merchant: z.string().max(100).nullable(),
    note: z.string().max(200).nullable(),
    account: z.string().max(60).nullable(),
    status: z.enum(["active", "void"]).nullable(),
  }),
  read_month_totals: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }),
  search_transactions: z.object({
    text: z.string().max(100).nullable(),
    from: isoDate.nullable(),
    to: isoDate.nullable(),
    category: category.nullable(),
    min_amount: z.number().nullable(),
    max_amount: z.number().nullable(),
    include_void: z.boolean().nullable(),
    limit: z.number().int().nullable(),
  }),
  save_rule: z.object({
    pattern: z.string().trim().min(1).max(60),
    match: z.enum(["exact", "contains"]),
    category,
    merchant: z.string().max(100),
    type: txType,
  }),
  save_memory: z.object({
    key: z.string().trim().min(1).max(60),
    value: z.string().max(500),
  }),
} as const;

export type ToolName = keyof typeof schemas;

export type ToolResult = { content: string; isError: boolean };

const ok = (v: unknown): ToolResult => ({ content: JSON.stringify(v), isError: false });
const fail = (message: string): ToolResult => ({ content: message, isError: true });

/** Runs one tool call against this message's session. */
export function runTool(session: Session, name: string, rawInput: unknown, today: string): ToolResult {
  if (!(name in schemas)) return fail(`Unknown tool ${name}`);
  const parsed = schemas[name as ToolName].safeParse(rawInput);
  if (!parsed.success) return fail(`Invalid input: ${z.prettifyError(parsed.error)}`);
  const input = parsed.data;
  const latest = addDays(today, 1); // allow 'tomorrow' at most (time zone slack)

  switch (name as ToolName) {
    case "add_transaction": {
      const i = input as z.infer<typeof schemas.add_transaction>;
      if (i.date > latest) return fail(`Date ${i.date} is in the future; today is ${today}.`);
      const account = i.account.trim() || session.defaultAccount || "";
      if (!account) {
        return fail(
          `No account given and no default set. Ask the user which account they usually pay with, save it with save_memory key '${DEFAULT_ACCOUNT_KEY}', then add the transaction.`,
        );
      }
      if (i.type === "income" && i.category !== "Income" && i.category !== "Transfer") {
        return fail("Income must use category 'Income' (or 'Transfer' for money moved between own accounts).");
      }
      const tx = session.addTransaction({ ...i, account });
      return ok({ saved: true, id: tx.id, date: tx.date, amount: tx.amount, category: tx.category, account: tx.account });
    }
    case "update_transaction": {
      const i = input as z.infer<typeof schemas.update_transaction>;
      if (i.date && i.date > latest) return fail(`Date ${i.date} is in the future; today is ${today}.`);
      const patch = Object.fromEntries(
        Object.entries({
          date: i.date,
          amount: i.amount,
          type: i.type,
          category: i.category,
          merchant: i.merchant,
          note: i.note,
          account: i.account,
          status: i.status,
        }).filter(([, v]) => v !== null),
      );
      const tx = session.updateTransaction(i.id, patch);
      if (!tx) return fail(`No transaction with id ${i.id}. Use search_transactions to find it.`);
      return ok({ updated: true, id: tx.id, date: tx.date, amount: tx.amount, category: tx.category, status: tx.status });
    }
    case "read_month_totals": {
      const i = input as z.infer<typeof schemas.read_month_totals>;
      return ok(monthTotals(session.data.transactions, i.month));
    }
    case "search_transactions": {
      const i = input as z.infer<typeof schemas.search_transactions>;
      const rows = searchTransactions(session.data.transactions, {
        text: i.text,
        from: i.from,
        to: i.to,
        category: i.category,
        minAmount: i.min_amount,
        maxAmount: i.max_amount,
        includeVoid: i.include_void,
        limit: i.limit,
      });
      return ok({
        count: rows.length,
        transactions: rows.map(({ id, date, amount, type, category, merchant, note, account, status }) => ({
          id,
          date,
          amount,
          type,
          category,
          merchant,
          note,
          account,
          ...(status === "void" ? { status } : {}),
        })),
      });
    }
    case "save_rule": {
      const i = input as z.infer<typeof schemas.save_rule>;
      const { created } = session.saveRule({ ...i, note: "" });
      return ok({ saved: true, created });
    }
    case "save_memory": {
      const i = input as z.infer<typeof schemas.save_memory>;
      session.saveMemory(i.key, i.value);
      return ok({ saved: true });
    }
  }
}
