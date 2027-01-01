// Chat history is kept only on this phone (localStorage), one list per signed-in account.

export type SentFile = {
  kind: "photo" | "statement";
  name: string;
  id?: string; // its copy on this phone (file-store.ts); missing in messages from before copies were kept
};

import type { Card } from "@/lib/finance/cards";
import type { Receipt } from "@/lib/finance/model";
import type { Step } from "@/lib/finance/steps";
import type { WorkListStatus } from "@/lib/finance/worklist";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  error?: string;
  receipts?: Receipt[]; // transactions saved or changed by this reply
  notes?: string[]; // other things saved (rules, memory)
  cards?: Card[]; // budget cards and charts shown with this reply
  saveError?: string;
  route?: "rule" | "haiku" | "sonnet";
  files?: SentFile[]; // photos or a statement sent with this message (their copies are in file-store.ts)
  part?: { index: number; count: number }; // a statement sent in parts: which part this message carried
  pending?: boolean; // still being written; left over when the phone closed the app meanwhile
  lost?: boolean; // the connection dropped and the server couldn't be asked: Retry looks for the reply first
  status?: string; // a tool running right now (not kept after the reply)
  steps?: Step[]; // what the AI thought and did, in order (shown folded under the reply; not sent back to the AI)
  cost?: number; // what the AI part of the reply cost, US dollars
};

const MAX_THINKING = 4000; // characters kept per thinking step

/** Adds streamed thinking text: to the thinking step in progress, or as a new one after a tool step. */
export function addThinking(steps: Step[] = [], text: string): Step[] {
  const last = steps[steps.length - 1];
  if (last?.kind === "thinking")
    return [
      ...steps.slice(0, -1),
      { kind: "thinking", text: (last.text + text).slice(0, MAX_THINKING) },
    ];
  return [
    ...steps,
    { kind: "thinking", text: text.trimStart().slice(0, MAX_THINKING) },
  ];
}

/**
 * The text sent back to the AI as history: the reply plus a line per saved transaction,
 * so the AI knows the ids when the user says "change that to 80".
 */
export function contentForHistory(m: ChatMessage): string {
  const lines = (m.receipts ?? []).map(
    (r) =>
      `[${r.action === "voided" || r.action === "deleted" ? r.action : "saved"} ${r.id}: ${r.date} ${r.label} ฿${r.amount} ${r.category} (${r.account})${r.statementDate ? `, the statement says ${r.statementDate}: date not changed, the user was asked` : ""}]`,
  );
  const files = (m.files ?? []).map((f) =>
    f.kind === "photo"
      ? `[photo sent: ${f.name}]`
      : `[statement sent: ${f.name}]`,
  );
  const cards = (m.cards ?? []).map(
    (c) =>
      `[${c.kind === "budget" ? "budget card" : `${c.kind} chart`} shown${"month" in c ? ` for ${c.month}` : ""}]`,
  );
  return [...files, m.content, ...cards, ...lines].filter(Boolean).join("\n");
}

const KEEP = 300; // older messages are dropped from the phone; the sheet keeps the money data

export function messagesKey(email: string) {
  return `finance-chat:v1:messages:${email.toLowerCase()}`;
}

export function loadMessages(email: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(messagesKey(email));
    const list = raw ? (JSON.parse(raw) as ChatMessage[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveMessages(email: string, messages: ChatMessage[]) {
  try {
    const kept = messages
      .slice(-KEEP)
      .map((m) => ({ ...m, status: undefined }));
    localStorage.setItem(messagesKey(email), JSON.stringify(kept));
  } catch {
    // Storage full or blocked (private mode): the chat still works, it just won't be remembered.
  }
}

/** The list being gone through one by one, as the last reply reported it (shown in a bar above the text box). */
export const listKey = (email: string) =>
  `finance-chat:v1:work-list:${email.toLowerCase()}`;

export function loadWorkList(email: string): WorkListStatus | null {
  try {
    const raw = localStorage.getItem(listKey(email));
    return raw ? (JSON.parse(raw) as WorkListStatus) : null;
  } catch {
    return null;
  }
}

export function saveWorkList(email: string, list: WorkListStatus | null) {
  try {
    if (list) localStorage.setItem(listKey(email), JSON.stringify(list));
    else localStorage.removeItem(listKey(email));
  } catch {
    // Storage blocked: the bar shows again after the next reply.
  }
}

/** Several tabs share one saved chat. Messages another tab saved that this tab never had are added in
 * time order; ones this tab had and dropped stay dropped. */
export function withOtherTabs(
  mine: ChatMessage[],
  stored: ChatMessage[],
  seen: Set<string>,
): ChatMessage[] {
  const extra = stored.filter((m) => !seen.has(m.id));
  if (!extra.length) return mine;
  return [...mine, ...extra].sort((a, b) => a.createdAt - b.createdAt);
}

/** The running summary of the older messages; `upTo` is the time of the last message in it. */
export type ChatSummary = { text: string; upTo: number };
export const NO_SUMMARY: ChatSummary = { text: "", upTo: 0 };

export const summaryKey = (email: string) =>
  `finance-chat:v1:summary:${email.toLowerCase()}`;

export function loadSummary(email: string): ChatSummary {
  try {
    const raw = localStorage.getItem(summaryKey(email));
    const s = raw ? (JSON.parse(raw) as ChatSummary) : null;
    return s && typeof s.text === "string" && typeof s.upTo === "number"
      ? s
      : NO_SUMMARY;
  } catch {
    return NO_SUMMARY;
  }
}

export function saveSummary(email: string, s: ChatSummary) {
  try {
    localStorage.setItem(summaryKey(email), JSON.stringify(s));
  } catch {
    // Storage blocked: the older messages just aren't summarised.
  }
}

export function clearMessages(email: string) {
  localStorage.removeItem(messagesKey(email));
  localStorage.removeItem(summaryKey(email));
}

/** The copies (file-store.ts) the saved chat still shows. */
export function usedFileIds(messages: ChatMessage[]): Set<string> {
  return new Set(
    messages.flatMap((m) => (m.files ?? []).flatMap((f) => f.id ?? [])),
  );
}

/** What is typed but not sent yet, so closing the app by accident doesn't lose it. Text only: photos and
 * PDFs are too big to keep here. */
const draftKey = (email: string) =>
  `finance-chat:v1:draft:${email.toLowerCase()}`;

export function loadDraft(email: string): string {
  try {
    return localStorage.getItem(draftKey(email)) ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(email: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(draftKey(email), text);
    else localStorage.removeItem(draftKey(email));
  } catch {
    // Storage blocked: the draft just isn't kept.
  }
}

export function newId() {
  return crypto.randomUUID();
}
