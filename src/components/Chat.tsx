"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { signOutOfApp } from "@/app/actions";
import { forgetCachedBoot, type Boot } from "@/components/App";
import { APP_NAME } from "@/lib/app-name";
import { historyToSend, type ChatEvent } from "@/lib/chat-protocol";
import {
  clearMessages,
  contentForHistory,
  loadMessages,
  newId,
  saveMessages,
  type ChatMessage,
} from "@/lib/client/chat-store";
import type { Receipt } from "@/lib/finance/model";

const SUGGESTIONS = ["ข้าวมันไก่ 60", "เดือนนี้ใช้ไปเท่าไหร่แล้ว?", "How much can I spend today?"];

export function Chat({
  boot,
  offline,
  onAuthLost,
}: {
  boot: Boot;
  offline?: boolean;
  onAuthLost: () => void;
}) {
  const email = boot.user.email;
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadMessages(email));
  const [streaming, setStreaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const sheetProblems = boot.sheet.tabs.filter((t) => t.state !== "ok");

  // Keep the newest message in view unless the user scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function update(fn: (m: ChatMessage[]) => ChatMessage[], persist = false) {
    setMessages((prev) => {
      const next = fn(prev);
      if (persist) saveMessages(email, next);
      return next;
    });
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || streaming) return;
    const userMsg: ChatMessage = { id: newId(), role: "user", content, createdAt: Date.now() };
    const reply: ChatMessage = { id: newId(), role: "assistant", content: "", createdAt: Date.now() };
    const history = historyToSend(
      [...messages.filter((m) => !m.error || m.receipts?.length), userMsg].map((m) => ({
        role: m.role,
        content: contentForHistory(m),
      })),
    );
    update((m) => [...m, userMsg, reply], true);
    stickToBottom.current = true;

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    const setReply = (fn: (r: ChatMessage) => ChatMessage, persist = false) =>
      update((m) => m.map((x) => (x.id === reply.id ? fn(x) : x)), persist);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
        signal: controller.signal,
      });
      if (res.status === 401) {
        onAuthLost();
        return;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "text") setReply((r) => ({ ...r, content: r.content + event.text, status: undefined }));
          else if (event.type === "route") setReply((r) => ({ ...r, route: event.route }));
          else if (event.type === "status") setReply((r) => ({ ...r, status: event.text }));
          else if (event.type === "saved")
            setReply((r) => ({ ...r, receipts: event.receipts, notes: event.notes, status: undefined }), true);
          else if (event.type === "save_failed") setReply((r) => ({ ...r, saveError: event.message, status: undefined }));
          else if (event.type === "error") setReply((r) => ({ ...r, error: event.message, status: undefined }));
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setReply((r) => ({ ...r, error: "Stopped. Anything already recorded is in your sheet." }));
      } else {
        const message = navigator.onLine ? (err as Error).message : "No connection. Try again when you're online.";
        setReply((r) => ({ ...r, error: message }));
      }
    } finally {
      setReply((r) => ({ ...r, status: undefined }), true);
      setStreaming(false);
      abortRef.current = null;
    }
  }

  function retry(id: string) {
    const i = messages.findIndex((m) => m.id === id);
    const lastUser = messages.slice(0, i).findLast((m) => m.role === "user");
    if (!lastUser) return;
    update((m) => m.filter((x) => x.id !== id && x.id !== lastUser.id), true);
    void send(lastUser.content);
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b border-border px-4 pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 flex-1 items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent font-semibold text-accent-foreground">
            ฿
          </span>
          <span className="font-semibold">{APP_NAME}</span>
          {offline && <span className="text-xs text-subtle">· offline</span>}
        </div>
        <a
          href={boot.sheet.url}
          target="_blank"
          rel="noreferrer"
          className="rounded-full p-2 text-subtle hover:bg-muted"
          aria-label="Open my Google Sheet"
          title="Open my Google Sheet"
        >
          <SheetIcon />
        </a>
        <div className="relative">
          <button
            className="rounded-full p-2 text-subtle hover:bg-muted"
            aria-label="Menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MenuIcon />
          </button>
          {menuOpen && (
            <>
              <button className="fixed inset-0 z-10 cursor-default" aria-hidden onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-border bg-surface p-1 shadow-lg">
                <div className="px-3 py-2 text-sm text-subtle">{email}</div>
                <button
                  className="w-full rounded-lg px-3 py-2 text-left hover:bg-muted"
                  onClick={() => {
                    if (confirm("Clear the chat on this phone? Your sheet is not touched.")) {
                      clearMessages(email);
                      setMessages([]);
                    }
                    setMenuOpen(false);
                  }}
                >
                  Clear chat on this phone
                </button>
                <form action={signOutOfApp} onSubmit={() => forgetCachedBoot()}>
                  <button type="submit" className="w-full rounded-lg px-3 py-2 text-left hover:bg-muted">
                    Sign out
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </header>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6">
          {boot.sheet.created && (
            <Notice>
              Created your sheet <b>{APP_NAME}</b> in Google Drive. All money data lives there.
            </Notice>
          )}
          {sheetProblems.length > 0 && (
            <Notice tone="warn">
              Sheet check: {sheetProblems.map((p) => `${p.tab} (${p.state})`).join(", ")}. Nothing was changed;
              fix the header row in the sheet to match.
            </Notice>
          )}
          {messages.length === 0 ? (
            <EmptyState name={boot.user.name} onPick={send} />
          ) : (
            messages.map((m, i) => (
              <Message
                key={m.id}
                message={m}
                live={streaming && i === messages.length - 1}
                streaming={streaming}
                onRetry={() => retry(m.id)}
              />
            ))
          )}
        </div>
      </div>

      <Composer
        disabled={false}
        streaming={streaming}
        onSend={send}
        onStop={() => abortRef.current?.abort()}
      />
    </div>
  );
}

function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" }) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 text-sm ${
        tone === "warn" ? "border-danger/40 text-danger" : "border-border bg-surface text-subtle"
      }`}
    >
      {children}
    </div>
  );
}

function EmptyState({ name, onPick }: { name: string; onPick: (text: string) => void }) {
  const first = name.split(" ")[0];
  return (
    <div className="flex flex-col items-center pt-16 text-center">
      <h2 className="text-2xl font-semibold">สวัสดี {first}</h2>
      <p className="mt-2 text-subtle">พิมพ์รายจ่ายหรือถามเรื่องเงินได้เลย · Type an expense or ask anything.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="rounded-full border border-border bg-surface px-4 py-2 text-sm active:scale-[0.98]"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = {
  web: "Looking it up…",
  add_transaction: "Recording…",
  update_transaction: "Updating…",
  read_month_totals: "Checking your sheet…",
  search_transactions: "Checking your sheet…",
  save_rule: "Learning that…",
  save_memory: "Remembering…",
};

function Message({
  message,
  live,
  streaming,
  onRetry,
}: {
  message: ChatMessage;
  live: boolean; // this reply is still streaming
  streaming: boolean;
  onRetry: () => void;
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-4 py-2.5">
          {message.content}
        </div>
      </div>
    );
  }
  const saved = (message.receipts?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-2">
      {message.content && (
        <div className="reply">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
      )}
      {live && (message.status || !message.content) && (
        <div className="flex items-center gap-2 py-1 text-sm text-subtle" aria-live="polite">
          <span className="flex gap-1">
            <span className="typing-dot">●</span>
            <span className="typing-dot [animation-delay:0.2s]">●</span>
            <span className="typing-dot [animation-delay:0.4s]">●</span>
          </span>
          {message.status && <span>{STATUS_TEXT[message.status] ?? "Working…"}</span>}
        </div>
      )}
      {saved && (
        <div className="flex flex-col gap-1.5">
          {message.receipts!.map((r) => (
            <ReceiptCard key={r.id} receipt={r} />
          ))}
        </div>
      )}
      {message.notes && message.notes.length > 0 && (
        <div className="text-xs text-subtle">{message.notes.map((n) => `✓ ${n}`).join(" · ")}</div>
      )}
      {message.route === "rule" && <div className="text-xs text-subtle">⚡ saved rule, no AI used</div>}
      {message.saveError && <div className="text-sm text-danger">{message.saveError}</div>}
      {message.error && (
        <div className="flex items-center gap-3 text-sm text-danger">
          <span>{message.error}</span>
          {/* No retry once something was saved: it would record it twice. */}
          {!streaming && !saved && (
            <button className="underline" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ReceiptCard({ receipt: r }: { receipt: Receipt }) {
  const voided = r.action === "voided";
  const sign = r.type === "income" ? "+" : "−";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
  const when = r.date === today ? "Today" : new Date(`${r.date}T00:00:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short" });
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-sm ${voided ? "opacity-60" : ""}`}
    >
      <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${voided ? "bg-muted text-subtle" : "bg-accent text-accent-foreground"}`}>
        {voided ? "×" : "✓"}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`truncate font-medium ${voided ? "line-through" : ""}`}>{r.label || r.category}</div>
        <div className="truncate text-xs text-subtle">
          {[r.category, r.account, when, r.action === "updated" ? "updated" : voided ? "cancelled" : ""]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
      <div className={`shrink-0 font-semibold tabular-nums ${voided ? "line-through" : ""} ${r.type === "income" ? "text-accent" : ""}`}>
        {sign}฿{r.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}
      </div>
    </div>
  );
}

function Composer({
  disabled,
  streaming,
  onSend,
  onStop,
}: {
  disabled: boolean;
  streaming: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grow with the text, up to about 6 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  function submit() {
    if (!text.trim() || streaming) return;
    onSend(text);
    setText("");
  }

  return (
    <div className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-2xl items-end gap-2 rounded-3xl border border-border bg-surface p-2 shadow-sm">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends on a computer; on a phone Enter makes a new line. Never send mid-IME (Thai input).
            const touch = window.matchMedia("(pointer: coarse)").matches;
            if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="ข้าว 60, ค่ารถ 45 … or ask a question"
          className="max-h-40 flex-1 resize-none bg-transparent px-3 py-2 text-base outline-none placeholder:text-subtle"
        />
        {streaming ? (
          <button
            onClick={onStop}
            aria-label="Stop"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background"
          >
            <span className="size-3 rounded-sm bg-background" />
          </button>
        ) : (
          <button
            onClick={submit}
            disabled={!text.trim()}
            aria-label="Send"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-30"
          >
            <ArrowUpIcon />
          </button>
        )}
      </div>
    </div>
  );
}

function ArrowUpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
      <path d="M12 19V5M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SheetIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 9h16M4 15h16M10 9v12" />
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <circle cx="12" cy="5" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="12" cy="19" r="1.8" />
    </svg>
  );
}
