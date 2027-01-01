"use client";

import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { connectCalendar, signOutOfApp } from "@/app/actions";
import { forgetCachedBoot, type Boot } from "@/components/App";
import { ChatCard } from "@/components/Cards";
import { People } from "@/components/People";
import { PdfPasswordForm } from "@/components/PdfPasswordForm";
import { PageThumb, SentFiles } from "@/components/SentFiles";
import { APP_NAME } from "@/lib/app-name";
import { formatDollars, type CreditStatus } from "@/lib/credit";
import {
  MAX_BODY_BYTES,
  MAX_IMAGES,
  MAX_STATEMENTS,
  historyStart,
  historyToSend,
  messagesToSummarize,
  type Attachments,
  type ChatEvent,
} from "@/lib/chat-protocol";
import {
  linesSaved,
  missedReply,
  missedText,
  replyReceived,
  reportError,
  savedAnywayText,
  stopReply,
} from "@/lib/client/dropped";
import { clearFiles, keepFile, tidyFiles } from "@/lib/client/file-store";
import {
  imageToBlob,
  makeThumb,
  PdfPasswordError,
  readStatement,
  shrinkImage,
  type Statement,
} from "@/lib/client/files";
import {
  notSentText,
  picturesFit,
  stepsFor,
  type SendStep,
  type ToSend,
} from "@/lib/client/send-steps";
import {
  addThinking,
  clearMessages,
  loadSummary,
  saveSummary,
  summaryKey,
  NO_SUMMARY,
  contentForHistory,
  loadMessages,
  newId,
  saveMessages,
  type ChatMessage,
  type SentFile,
  loadWorkList,
  saveWorkList,
  loadDraft,
  saveDraft,
  messagesKey,
  listKey,
  usedFileIds,
  withOtherTabs,
} from "@/lib/client/chat-store";
import type { Receipt } from "@/lib/finance/model";
import type { Step } from "@/lib/finance/steps";
import { formatUsd } from "@/lib/finance/usage";
import { Dashboard } from "@/components/Dashboard";
import { DaySettings } from "@/components/DaySettings";
import { baht } from "@/lib/finance/cards";

const SUGGESTIONS = [
  "ข้าวมันไก่ 60",
  "เดือนนี้ใช้ไปเท่าไหร่แล้ว?",
  "How much can I spend today?",
];

/** For buttons used while typing: a tap would take the focus from the text box, which closes the keyboard. */
const keepKeyboard = (e: React.MouseEvent) => e.preventDefault();

const COPY_MS = 15 * 60_000; // how long the server keeps a finished reply (reply-copy.ts)

/** The server refused the message, or it never left the phone: there is no reply to look for. */
class SentNothing extends Error {}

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
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadMessages(email),
  );
  // The older messages in short, sent along so the AI doesn't forget them (kept on this phone).
  const [summary, setSummary] = useState(() => loadSummary(email));
  const summarizing = useRef(false);
  const [streaming, setStreaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false); // the owner's People & AI credit page
  const [daysOpen, setDaysOpen] = useState(false); // Months & credit cards
  // AI credit from the start-up data, with the latest "left" from a reply (until the next start-up).
  const [creditLeft, setCreditLeft] = useState<{
    base: CreditStatus | undefined;
    left: number;
  } | null>(null);
  const credit: CreditStatus | undefined =
    boot.credit && creditLeft?.base === boot.credit
      ? { ...boot.credit, left: creditLeft.left }
      : boot.credit;
  // Whether a connected calendar is used, with the latest change from the menu or the chat.
  const [calendarSet, setCalendarSet] = useState<{
    base: Boot;
    on: boolean;
  } | null>(null);
  const calendarOn =
    calendarSet?.base === boot ? calendarSet.on : boot.calendarOn !== false;
  // The list being gone through one by one (kept in the sheet; this is what the last reply said about it).
  const [workList, setWorkList] = useState(() => loadWorkList(email));
  // Chat or the dashboard ("Overview"); the dashboard is mounted the first time it is opened.
  const [view, setView] = useState<"chat" | "dashboard">("chat");
  const [dashboardOpened, setDashboardOpened] = useState(false);
  const show = (v: "chat" | "dashboard") => {
    setView(v);
    if (v === "dashboard") setDashboardOpened(true);
  };
  useEffect(() => {
    // Back in the chat: show the newest message again (the list was hidden, its scroll may be lost).
    if (view === "chat" && stickToBottom.current) {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [view]);
  // Goes up each time a reply saves something, so the dashboard knows to load again.
  const [dataVersion, setDataVersion] = useState(0);
  const stopRef = useRef<(() => void) | null>(null); // stops the reply being written
  // The chat as it is now (a statement's parts are sent one after another, each needing the one before).
  const messagesRef = useRef<ChatMessage[]>([]);
  // Statements (or parts of a long one) still to send, by the user message that sends the next one (for Retry).
  const [sendJobs, setSendJobs] = useState(
    () => new Map<string, { steps: SendStep[]; next: number }>(),
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [awayFromBottom, setAwayFromBottom] = useState(false); // shows the ↓ button

  const sheetProblems = boot.sheet.tabs.filter((t) => t.state !== "ok");

  // Keep the newest message in view unless the user scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The first message the AI will see with the next message (the same cut as historyToSend); the divider
  // goes above it once older messages fall out and aren't in the summary (it couldn't be written: offline, or
  // no AI credit). -1 = the AI knows everything, in full or in short.
  const contextFrom = useMemo(() => {
    const start = historyStart([
      ...messages.map(forHistory),
      { role: "user", content: "next" },
    ]);
    return messages
      .slice(0, start)
      .some((m) => m.createdAt > summary.upTo && forHistory(m).content.trim())
      ? start
      : -1;
  }, [messages, summary.upTo]);

  // iPhone keyboard: iOS slides the page up by itself, smoothly; we don't resize or move anything (that
  // fought the animation and stuttered). We only drop the home-bar space under the text box (.composer)
  // and keep the newest message in view, scrolling once when the keyboard has finished moving.
  const resizingUntil = useRef(0); // scroll events while the keyboard moves aren't the user's
  const closedByDrag = useRef(false); // the user dragged the messages: let them read, don't jump to the bottom
  const [keyboard, setKeyboard] = useState(false); // up while a text box is selected on a phone
  // The flag is also put on the page straight away in the focus event (not on React's next render), so the
  // home-bar space under the text box is already going when iOS measures where to slide the page.
  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  // Heights of the floating bars, as CSS variables set right away (no React render): when the text box
  // changes height (keyboard, a second line, a photo) the space under the messages follows in that frame.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ro = new ResizeObserver(() => {
      root.style.setProperty(
        "--top-h",
        `${headerRef.current?.offsetHeight ?? 0}px`,
      );
      root.style.setProperty(
        "--bottom-h",
        `${bottomRef.current?.offsetHeight ?? 0}px`,
      );
      // The text box grew (a second line, a photo): keep the newest message above it. While the keyboard
      // moves, the visualViewport handler does this once it has settled.
      const el = scrollRef.current;
      if (
        el &&
        stickToBottom.current &&
        !closedByDrag.current &&
        Date.now() >= resizingUntil.current
      )
        el.scrollTop = el.scrollHeight;
    });
    if (headerRef.current) ro.observe(headerRef.current);
    if (bottomRef.current) ro.observe(bottomRef.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const vv = window.visualViewport;
    let frame = 0;
    const toBottom = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (el && stickToBottom.current && !closedByDrag.current)
          el.scrollTop = el.scrollHeight;
      });
    };
    // Once the keyboard has settled: make room for the part of the page iOS slid off the top, without
    // moving what is being read.
    let touching = false;
    let hidden = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const makeRoom = () => {
      clearTimeout(settle);
      settle = setTimeout(() => {
        const el = scrollRef.current;
        if (!vv || !el || vv.scale > 1.01) return;
        if (touching) return makeRoom(); // never under a moving finger
        const now = rootRef.current?.hasAttribute("data-keyboard")
          ? Math.max(0, Math.round(vv.pageTop))
          : 0;
        if (now === hidden) return;
        const top = el.scrollTop + now - hidden;
        hidden = now;
        rootRef.current?.style.setProperty("--hidden-h", `${now}px`);
        resizingUntil.current = Date.now() + 100;
        el.scrollTop =
          stickToBottom.current && !closedByDrag.current
            ? el.scrollHeight
            : top;
      }, 250);
    };
    const onResize = () => {
      resizingUntil.current = Date.now() + 400;
      toBottom();
      makeRoom();
    };
    // Like LINE: the messages scroll with the keyboard open; it closes when the finger pulls down into the
    // text box.
    const list = scrollRef.current;
    let startY = 0;
    const onTouchStart = (e: TouchEvent) => {
      touching = true;
      startY = e.touches[0].clientY;
    };
    const onTouchMove = (e: TouchEvent) => {
      resizingUntil.current = 0; // this scroll is the user's
      const active = document.activeElement;
      if (!list || e.touches.length !== 1) return;
      if (!(active instanceof HTMLTextAreaElement)) return;
      const { clientY } = e.touches[0];
      const textBoxTop = bottomRef.current?.getBoundingClientRect().top;
      const down = clientY - startY;
      if (down > 10 && textBoxTop !== undefined && clientY >= textBoxTop) {
        closedByDrag.current = true;
        active.blur();
        return;
      }
      // Nothing left to scroll that way: iOS would drag the whole page, text box included, instead.
      const atTop = list.scrollTop <= 0;
      const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
      if (e.cancelable && ((down > 0 && atTop) || (down < 0 && atEnd)))
        e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      touching = e.touches.length > 0;
    };
    const isTextBox = (t: EventTarget | null) =>
      t instanceof HTMLTextAreaElement ||
      (t instanceof HTMLInputElement &&
        ["text", "password", "search"].includes(t.type));
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const onFocus = (e: FocusEvent) => {
      if (!touch || !isTextBox(e.target)) return;
      const el = scrollRef.current; // was the user at the bottom before the keyboard moved anything?
      if (el)
        stickToBottom.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      resizingUntil.current = Date.now() + 800;
      rootRef.current?.setAttribute("data-keyboard", "");
      setKeyboard(true);
      makeRoom();
    };
    const onBlur = (e: FocusEvent) => {
      if (!touch || !isTextBox(e.target)) return;
      resizingUntil.current = Date.now() + 800;
      rootRef.current?.removeAttribute("data-keyboard");
      setKeyboard(false);
      makeRoom();
      if (closedByDrag.current)
        setTimeout(() => (closedByDrag.current = false), 1000);
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    vv?.addEventListener("resize", onResize);
    list?.addEventListener("touchstart", onTouchStart, { passive: true });
    list?.addEventListener("touchmove", onTouchMove, { passive: false });
    list?.addEventListener("touchend", onTouchEnd);
    list?.addEventListener("touchcancel", onTouchEnd);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      list?.removeEventListener("touchstart", onTouchStart);
      list?.removeEventListener("touchmove", onTouchMove);
      list?.removeEventListener("touchend", onTouchEnd);
      list?.removeEventListener("touchcancel", onTouchEnd);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      vv?.removeEventListener("resize", onResize);
    };
  }, []);

  // Every message this tab has had: another tab's new ones are told apart from ones removed here.
  const seenIds = useRef<Set<string> | null>(null);
  const seen = () =>
    (seenIds.current ??= new Set(messagesRef.current.map((m) => m.id)));

  function update(fn: (m: ChatMessage[]) => ChatMessage[], persist = false) {
    setMessages((prev) => {
      let next = fn(prev);
      const ids = seen();
      prev.forEach((m) => ids.add(m.id));
      next.forEach((m) => ids.add(m.id));
      if (persist) {
        // Another tab may have saved since: keep its messages instead of writing over them.
        next = withOtherTabs(next, loadMessages(email), ids);
        next.forEach((m) => ids.add(m.id));
        saveMessages(email, next);
      }
      messagesRef.current = next;
      return next;
    });
  }

  // Another tab (on a computer) saved the chat or the list bar: show the same here.
  const streamingRef = useRef(false);
  useEffect(() => {
    streamingRef.current = streaming;
  }, [streaming]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === listKey(email)) setWorkList(loadWorkList(email));
      if (e.key === summaryKey(email)) setSummary(loadSummary(email));
      if (e.key !== messagesKey(email)) return;
      const stored = loadMessages(email);
      setMessages((prev) => {
        const ids = seen();
        prev.forEach((m) => ids.add(m.id));
        // Mid-reply here: only add what's new (this reply saves the whole chat when it ends).
        const next = streamingRef.current
          ? withOtherTabs(prev, stored, ids)
          : stored;
        next.forEach((m) => ids.add(m.id));
        messagesRef.current = next;
        return next;
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [email]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  // Copies of sent files whose message is gone, or over the limit, are dropped when the app opens.
  useEffect(() => {
    void tidyFiles(email, usedFileIds(loadMessages(email)));
  }, [email]);

  /** Sends a message; several statements, or the parts of a long one, go one after another. */
  async function sendMessage(text: string, extra?: ToSend) {
    if (!extra) return void (await send(text));
    await sendSteps(stepsFor(text, extra));
  }

  async function sendSteps(steps: SendStep[], from = 0) {
    for (let i = from; i < steps.length; i++) {
      const { text, ...extra } = steps[i];
      let sentId = "";
      const sent = await send(text, extra, (userId) => {
        sentId = userId;
        if (steps.length > 1)
          setSendJobs((m) => new Map(m).set(userId, { steps, next: i }));
      });
      if (sent) continue;
      // Stopped or failed: say what is still waiting. Retry on that reply sends this step again, then the rest.
      const waiting = notSentText(steps, i);
      if (waiting)
        update(
          (m) =>
            m.map((x, n) =>
              m[n - 1]?.id === sentId
                ? { ...x, error: [x.error, waiting].filter(Boolean).join(" ") }
                : x,
            ),
          true,
        );
      return;
    }
  }

  /**
   * Folds messages about to fall out of what the AI sees into the summary. Runs quietly after a reply: when
   * it fails, the next reply tries again.
   */
  async function updateSummary() {
    if (summarizing.current) return;
    summarizing.current = true;
    try {
      for (;;) {
        const before = loadSummary(email);
        const batch = messagesToSummarize(
          messagesRef.current.map((m) => ({
            ...forHistory(m),
            at: m.createdAt,
          })),
          before.upTo,
        );
        if (!batch) return;
        const res = await fetch("/api/summary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            summary: before.text,
            messages: batch.messages,
          }),
        });
        if (!res.ok) return;
        const body = (await res.json()) as {
          summary: string;
          left: number | null;
        };
        if (body.left !== null)
          setCreditLeft({ base: boot.credit, left: body.left });
        // The chat was cleared, or another tab wrote the summary meanwhile: drop this one.
        if (
          loadSummary(email).upTo !== before.upTo ||
          !messagesRef.current.some((m) => m.createdAt === batch.upTo)
        )
          return;
        const next = { text: body.summary, upTo: batch.upTo };
        saveSummary(email, next);
        if (loadSummary(email).upTo !== next.upTo) return; // storage blocked: don't loop
        setSummary(next);
      }
    } catch {
      // Offline: tried again after the next reply.
    } finally {
      summarizing.current = false;
    }
  }

  const setReplyOf = (
    id: string,
    fn: (r: ChatMessage) => ChatMessage,
    persist = false,
  ) => update((m) => m.map((x) => (x.id === id ? fn(x) : x)), persist);

  /** Shows one event of a reply, as it arrives or from the server's copy. */
  function applyEvent(id: string, event: ChatEvent) {
    const setReply = (fn: (r: ChatMessage) => ChatMessage, persist = false) =>
      setReplyOf(id, fn, persist);
    if (event.type === "text")
      setReply((r) => ({
        ...r,
        content: r.content + event.text,
        status: undefined,
      }));
    else if (event.type === "route")
      setReply((r) => ({ ...r, route: event.route }));
    else if (event.type === "status")
      setReply((r) => ({ ...r, status: event.text }));
    else if (event.type === "progress")
      setReply((r) => ({ ...r, status: `progress:${event.text}` }));
    else if (event.type === "thinking")
      setReply((r) => ({
        ...r,
        steps: addThinking(r.steps, event.text),
      }));
    else if (event.type === "step")
      setReply((r) => ({
        ...r,
        steps: [...(r.steps ?? []), event.step],
        status: undefined,
      }));
    else if (event.type === "card")
      setReply((r) => ({
        ...r,
        cards: [...(r.cards ?? []), event.card],
      }));
    else if (event.type === "work_list") {
      setWorkList(event.list);
      saveWorkList(email, event.list);
    } else if (event.type === "credit")
      setCreditLeft({ base: boot.credit, left: event.left });
    else if (event.type === "calendar")
      setCalendarSet({ base: boot, on: event.on });
    else if (event.type === "usage")
      setReply((r) => ({ ...r, cost: (r.cost ?? 0) + event.usd }));
    else if (event.type === "saved") {
      if (event.receipts.length || event.notes.length)
        setDataVersion((v) => v + 1);
      setReply(
        (r) => ({
          ...r,
          receipts: event.receipts,
          notes: event.notes,
          status: undefined,
        }),
        true,
      );
    } else if (event.type === "save_failed") {
      setReply((r) => ({
        ...r,
        saveError: event.message,
        status: undefined,
      }));
    } else if (event.type === "error") {
      setReply((r) => ({
        ...r,
        error: event.message,
        status: undefined,
      }));
    }
  }

  /**
   * After a dropped connection: shows the reply the server finished meanwhile. Returns whether it ended well,
   * or why there is none.
   */
  async function fetchMissed(
    id: string,
    signal: AbortSignal,
  ): Promise<"ok" | "failed" | "none" | "unknown"> {
    setReplyOf(id, (r) => ({
      ...r,
      error: undefined,
      status: "progress:Getting your reply…",
    }));
    const missed = await missedReply(id, signal);
    if (missed.state !== "done") return missed.state;
    // From the start: what had arrived is in the copy too.
    setReplyOf(id, ({ id, role, createdAt, pending }) => ({
      id,
      role,
      createdAt,
      pending,
      content: "",
    }));
    missed.events.forEach((e) => applyEvent(id, e));
    setReplyOf(id, (r) => ({ ...r, pending: undefined }), true);
    replyReceived(id);
    return missed.events.some(
      (e) => e.type === "error" || e.type === "save_failed",
    )
      ? "failed"
      : "ok";
  }

  /** Looks for a reply outside of send(): after the phone closed the app meanwhile, or on Retry. */
  async function recover(reply: ChatMessage) {
    const controller = new AbortController();
    stopRef.current = () => {
      controller.abort();
      stopReply(reply.id);
    };
    setStreaming(true);
    try {
      const got = await fetchMissed(reply.id, controller.signal);
      // Another tab got it first (and had the copy deleted): show what it saved.
      const saved = loadMessages(email).find((m) => m.id === reply.id);
      if (got === "none" && saved && !saved.pending && !saved.lost) {
        setReplyOf(reply.id, () => saved);
        return saved.error || saved.saveError ? "failed" : "ok";
      }
      if (got === "none" || got === "unknown")
        setReplyOf(reply.id, (r) => ({
          ...r,
          lost: got === "unknown" && !controller.signal.aborted,
          error: controller.signal.aborted
            ? "Stopped. Anything already recorded is in your sheet."
            : missedText(got, true),
        }));
      return got;
    } finally {
      setReplyOf(
        reply.id,
        (r) => ({ ...r, status: undefined, pending: undefined }),
        true,
      );
      setStreaming(false);
      stopRef.current = null;
    }
  }

  // The phone closed the app while a reply was being written: get it now.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const waiting = loadMessages(email).filter((m) => m.pending);
    void (async () => {
      for (const m of waiting) {
        const list = messagesRef.current;
        const asked = list[list.findIndex((x) => x.id === m.id) - 1];
        await recover(m);
        // What came after this part was only in the app's memory.
        if (asked?.part && asked.part.index < asked.part.count)
          setReplyOf(
            m.id,
            (r) => ({
              ...r,
              error: [
                r.error,
                "The parts after this one were not sent. Attach the statement again to go on.",
              ]
                .filter(Boolean)
                .join(" "),
            }),
            true,
          );
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the app opens
  }, []);

  /** Returns whether the reply finished without an error. */
  async function send(
    text: string,
    extra?: {
      attachments: Attachments;
      files: SentFile[];
      part?: { index: number; count: number };
    },
    onUserMessage?: (id: string) => void,
    stopList?: boolean,
  ): Promise<boolean> {
    const content = text.trim();
    if (!content && !extra) return false;
    let failed = false;
    const userMsg: ChatMessage = {
      id: newId(),
      role: "user",
      content: content || defaultFileText(extra?.files ?? []),
      createdAt: Date.now(),
      files: extra?.files,
      part: extra?.part,
    };
    const reply: ChatMessage = {
      id: newId(),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      pending: true,
    };
    onUserMessage?.(userMsg.id);
    const history = historyToSend(
      [...messagesRef.current, userMsg].map(forHistory),
    );
    update((m) => [...m, userMsg, reply], true);
    stickToBottom.current = true;

    const controller = new AbortController();
    stopRef.current = () => {
      controller.abort();
      stopReply(reply.id);
    };
    setStreaming(true);
    const setReply = (fn: (r: ChatMessage) => ChatMessage, persist = false) =>
      setReplyOf(reply.id, fn, persist);
    // The phone's own connection, apart from Stop: given up when it turns out dead after switching apps.
    const connection = new AbortController();
    controller.signal.addEventListener("abort", () => connection.abort());
    let lastHeard = Date.now();
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const began = Date.now();
    let startedAt = ""; // server time; empty until the reply begins to arrive
    let complete = false; // everything that matters arrived, whatever happens to the connection after
    let left = false; // the app went to the background, or the phone was locked, meanwhile
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        left = true;
        return;
      }
      // Back: the server says something every 15 s. Silent for longer = dead, though iPhone may not say so.
      const back = Date.now();
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        if (lastHeard < back) connection.abort();
      }, 20_000);
    };
    document.addEventListener("visibilitychange", onHide);

    try {
      const body = JSON.stringify({
        replyId: reply.id,
        messages: history,
        summary: loadSummary(email).text || undefined,
        attachments: extra?.attachments,
        ...(stopList ? { stopList: true } : {}),
      });
      if (body.length > MAX_BODY_BYTES)
        throw new SentNothing(
          "Too big to send. Try fewer photos, or a statement with fewer pages.",
        );
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: connection.signal,
      });
      if (res.status === 401) {
        onAuthLost();
        return false;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new SentNothing(data.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        lastHeard = Date.now();
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "started") startedAt = event.at;
          else if (event.type === "done" || event.type === "saved")
            complete = true;
          else if (event.type === "error" || event.type === "save_failed")
            failed = true;
          applyEvent(reply.id, event);
        }
      }
      // Every reply ends with "done": without it the connection was cut, even if it closed quietly.
      if (!complete) throw new Error("The connection was cut off.");
      replyReceived(reply.id);
    } catch (err) {
      const stopped = () =>
        setReply((r) => ({
          ...r,
          error: "Stopped. Anything already recorded is in your sheet.",
        }));
      if (controller.signal.aborted) {
        failed = true;
        stopped();
      } else if (err instanceof SentNothing) {
        failed = true;
        setReply((r) => ({ ...r, error: (err as Error).message }));
      } else if (!complete) {
        clearTimeout(watchdog);
        const seconds = Math.round((Date.now() - began) / 1000);
        const online = navigator.onLine;
        const statement = extra?.attachments.statement;
        // The server goes on without us: get the finished reply.
        const got = await fetchMissed(reply.id, controller.signal);
        const found = got === "ok" || got === "failed";
        // No copy of a statement's reply: it may be saved all the same, so look in the sheet too.
        let lines: number | null = null;
        if (!found && statement && startedAt) {
          setReply((r) => ({
            ...r,
            error: undefined,
            status: "progress:Connection dropped. Checking your sheet…",
          }));
          lines = await linesSaved(
            statement.fileHash,
            startedAt,
            controller.signal,
          );
        }
        if (found) {
          failed = got === "failed";
        } else if (lines !== null) {
          const text = savedAnywayText(lines, extra?.part);
          failed = false;
          setDataVersion((v) => v + 1);
          setReply((r) => ({
            ...r,
            content: [r.content.trim(), text].filter(Boolean).join("\n\n"),
          }));
        } else {
          failed = true;
          if (controller.signal.aborted) stopped();
          else
            setReply((r) => ({
              ...r,
              lost: got === "unknown",
              error: missedText(
                got,
                !!startedAt || Date.now() - began > COPY_MS,
              ),
            }));
        }
        reportError({
          kind: statement
            ? "statement"
            : extra?.attachments.images?.length
              ? "photo"
              : "chat",
          message: (err as Error).message,
          seconds,
          left,
          online,
          ...(extra?.part
            ? { part: `${extra.part.index}/${extra.part.count}` }
            : {}),
          found,
          ...(statement && !found ? { saved: lines !== null } : {}),
        });
      }
    } finally {
      document.removeEventListener("visibilitychange", onHide);
      clearTimeout(watchdog);
      setReply((r) => ({ ...r, status: undefined, pending: undefined }), true);
      setStreaming(false);
      stopRef.current = null;
    }
    if (!failed) void updateSummary();
    return !failed;
  }

  async function retry(id: string) {
    // The reply may be finished on the server: sending again would save and cost twice.
    const reply = messages.find((m) => m.id === id);
    // When it is gone there too, this says to check the sheet, and the next Retry sends it again.
    const i = messages.findIndex((m) => m.id === id);
    const lastUser = messages.slice(0, i).findLast((m) => m.role === "user");
    if (!lastUser) return;
    const job = sendJobs.get(lastUser.id);
    if (reply?.lost) {
      const got = await recover(reply);
      if (got === "ok" && job) await sendSteps(job.steps, job.next + 1); // the parts after it
      return;
    }
    if (lastUser.files?.length && !job) return; // what was sent isn't kept: the user attaches them again
    update((m) => m.filter((x) => x.id !== id && x.id !== lastUser.id), true);
    if (job)
      void sendSteps(job.steps, job.next); // this one again, then the rest
    else void send(lastUser.content);
  }

  return (
    <div
      ref={rootRef}
      className="relative h-dvh overflow-hidden"
      // With the keyboard up, the home-bar space under the text box is covered anyway: drop it (see .composer).
      data-keyboard={keyboard ? "" : undefined}
    >
      {/* The bars float over the content as glass; the content scrolls under them. Their heights are kept
          in --top-h and --bottom-h (see the ResizeObserver above), so nothing is hidden behind them. */}
      <header
        ref={headerRef}
        className="pointer-events-none absolute inset-x-0 top-0 z-20 isolate flex items-center gap-1.5 pr-2 pl-4 pt-[env(safe-area-inset-top)]"
      >
        {/* No bar: the buttons float, like iOS. A soft fade at the top edge keeps text scrolling under them
            from colliding with them. Taps between the buttons go through to the content. (The fade is its
            own layer: a blur on the header would also trap the menu's "tap outside to close" layer.) */}
        <div
          aria-hidden
          className="scroll-edge absolute inset-x-0 top-0 -z-10 h-[calc(100%+1.75rem)]"
        />
        <div className="flex h-14 min-w-0 flex-1 items-center gap-2">
          <ViewSwitch view={view} onPick={show} />
          {offline && (
            <span className="glass pointer-events-auto rounded-full px-2.5 py-1 text-xs text-subtle">
              offline
            </span>
          )}
        </div>
        <a
          href={boot.sheet.url}
          target="_blank"
          rel="noreferrer"
          className="glass hover-lift pointer-events-auto flex size-11 items-center justify-center rounded-full text-foreground/80 shadow-sm active:scale-110 motion-safe:transition-transform motion-safe:duration-200"
          aria-label="Open my Google Sheet"
          title="Open my Google Sheet"
        >
          <SheetIcon />
        </a>
        <div className="pointer-events-auto relative">
          <button
            className="glass hover-lift flex size-11 items-center justify-center rounded-full text-foreground/80 shadow-sm active:scale-110 motion-safe:transition-transform motion-safe:duration-200"
            aria-label="Menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MenuIcon />
          </button>
          {menuOpen && (
            <>
              <button
                className="fixed inset-0 z-10 cursor-default"
                aria-hidden
                onClick={() => setMenuOpen(false)}
              />
              <div className="glass-menu absolute right-0 z-20 mt-2 w-64 rounded-2xl p-1">
                <div className="px-3 py-2 text-sm text-subtle">{email}</div>
                {credit && !credit.admin && <CreditBox credit={credit} />}
                {credit?.admin && (
                  <button
                    className="flex w-full items-center justify-between rounded-lg px-3 py-3 text-left hover:bg-muted active:bg-muted"
                    onClick={() => {
                      setMenuOpen(false);
                      setPeopleOpen(true);
                    }}
                  >
                    People &amp; AI credit
                    <span aria-hidden className="text-lg text-subtle/70">
                      ›
                    </span>
                  </button>
                )}
                <button
                  className="flex w-full items-center justify-between rounded-lg px-3 py-3 text-left hover:bg-muted active:bg-muted"
                  onClick={() => {
                    setMenuOpen(false);
                    setDaysOpen(true);
                  }}
                >
                  <span>
                    Months &amp; credit cards
                    <span className="mt-0.5 block text-xs text-subtle">
                      Start day, closing and due days
                    </span>
                  </span>
                  <span aria-hidden className="text-lg text-subtle/70">
                    ›
                  </span>
                </button>
                <button
                  className="w-full rounded-lg px-3 py-3 text-left hover:bg-muted active:bg-muted"
                  onClick={() => {
                    if (
                      confirm(
                        "Clear the chat on this phone, with its copies of photos and PDFs? Your sheet is not touched.",
                      )
                    ) {
                      clearMessages(email);
                      clearFiles(email).catch(() =>
                        alert(
                          "The copies of photos and PDFs couldn't be deleted. Close the app, open it and clear the chat again.",
                        ),
                      );
                      messagesRef.current = [];
                      setMessages([]);
                      setSummary(NO_SUMMARY);
                    }
                    setMenuOpen(false);
                  }}
                >
                  Clear chat on this phone
                </button>
                <CalendarItem
                  connected={boot.calendar}
                  on={calendarOn}
                  onChange={(on) => setCalendarSet({ base: boot, on })}
                  onAuthLost={onAuthLost}
                />
                <form action={signOutOfApp} onSubmit={() => forgetCachedBoot()}>
                  <button
                    type="submit"
                    className="w-full rounded-lg px-3 py-3 text-left hover:bg-muted active:bg-muted"
                  >
                    Sign out
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </header>

      {dashboardOpened && (
        <div className={view === "dashboard" ? "absolute inset-0" : "hidden"}>
          <Dashboard
            email={email}
            active={view === "dashboard"}
            version={dataVersion}
            onAuthLost={onAuthLost}
            onOpenChat={() => show("chat")}
            onSettings={() => setDaysOpen(true)}
            onAsk={(text) => {
              show("chat");
              void sendMessage(text);
            }}
          />
        </div>
      )}
      {peopleOpen && <People onClose={() => setPeopleOpen(false)} />}
      {daysOpen && (
        <DaySettings
          onClose={() => setDaysOpen(false)}
          onSaved={() => setDataVersion((v) => v + 1)}
          onAuthLost={onAuthLost}
        />
      )}
      {/* The chat stays mounted on the dashboard: a reply keeps streaming, typed text and photos stay. */}
      <div
        ref={scrollRef}
        className={
          view === "chat"
            ? "absolute inset-0 overflow-y-auto overscroll-contain"
            : "hidden"
        }
        onScroll={(e) => {
          if (Date.now() < resizingUntil.current) return; // the keyboard moved, not the user
          const el = e.currentTarget;
          const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          stickToBottom.current = fromBottom < 80;
          setAwayFromBottom(fromBottom > 400);
        }}
      >
        {/* --hidden-h: what the iPhone slid off the top for the keyboard, so the oldest message can be reached. */}
        <div
          aria-hidden
          style={{
            height: "calc(var(--top-h, 3.5rem) + var(--hidden-h, 0px))",
          }}
        />
        <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6">
          {boot.sheet.created && (
            <Notice>
              Created your sheet <b>{APP_NAME}</b> in Google Drive. All money
              data lives there.
            </Notice>
          )}
          {sheetProblems.length > 0 && (
            <Notice tone="warn">
              Sheet check:{" "}
              {sheetProblems.map((p) => `${p.tab} (${p.state})`).join(", ")}.
              Nothing was changed; fix the header row in the sheet to match.
            </Notice>
          )}
          {messages.length === 0 ? (
            <EmptyState name={boot.user.name} onPick={send} />
          ) : (
            messages.map((m, i) => (
              <Fragment key={m.id}>
                {dayOf(m.createdAt) !== dayOf(messages[i - 1]?.createdAt) && (
                  <DayDivider at={m.createdAt} />
                )}
                {i === contextFrom && <ContextDivider />}
                <Message
                  message={m}
                  live={streaming && i === messages.length - 1}
                  streaming={streaming}
                  onRetry={() => void retry(m.id)}
                  canRetry={(() => {
                    const lastUser = messages
                      .slice(0, i)
                      .findLast((x) => x.role === "user");
                    return (
                      m.lost ||
                      !lastUser?.files?.length ||
                      sendJobs.has(lastUser.id)
                    );
                  })()}
                />
                {!(streaming && i === messages.length - 1) && (
                  <MessageTime
                    at={m.createdAt}
                    mine={m.role === "user"}
                    text={m.content}
                  />
                )}
              </Fragment>
            ))
          )}
        </div>
        <div aria-hidden style={{ height: "var(--bottom-h, 9rem)" }} />
      </div>

      <div
        ref={bottomRef}
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
      >
        <div className={view === "chat" ? "relative" : "hidden"}>
          {/* Scrolled up to read: a glass ↓ just above the text box jumps back to the newest message. */}
          <button
            type="button"
            aria-label="Go to the newest message"
            onMouseDown={keepKeyboard}
            tabIndex={awayFromBottom ? 0 : -1}
            aria-hidden={!awayFromBottom}
            onClick={() => {
              const el = scrollRef.current;
              if (!el) return;
              stickToBottom.current = true;
              setAwayFromBottom(false);
              el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
            }}
            className={`glass hover-lift absolute bottom-full left-1/2 mb-2 flex size-11 -translate-x-1/2 items-center justify-center rounded-full text-foreground/80 active:scale-110 motion-safe:transition-[opacity,scale,transform] motion-safe:duration-200 ${
              awayFromBottom
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none scale-75 opacity-0"
            }`}
          >
            <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
              <path
                d="M12 5v14m-6-6 6 6 6-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {workList && (
            <div className="px-3 pt-1">
              <div className="glass pointer-events-auto mx-auto flex min-h-11 max-w-2xl items-center gap-2 rounded-full pr-0.5 pl-4 text-xs text-subtle">
                <span className="truncate">
                  {[
                    workList.title
                      ? `Going through: ${workList.title} · ${workList.done}/${workList.total}`
                      : "For now",
                    ...(workList.notes ?? []),
                  ].join(" · ")}
                </span>
                <button
                  type="button"
                  aria-label="Stop this list and the for-now notes"
                  onMouseDown={keepKeyboard}
                  disabled={streaming}
                  onClick={() =>
                    void send("หยุดไล่รายการนี้ก่อน", undefined, undefined, true)
                  }
                  className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-full text-sm hover:bg-muted active:bg-muted disabled:opacity-40"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          {credit?.left != null && credit.left < credit.low && (
            <div className="px-3 pt-1">
              <div
                role="status"
                className="glass mx-auto flex min-h-9 max-w-2xl items-center rounded-full px-4 text-xs text-subtle"
              >
                <span className="truncate">
                  {credit.left <= 0
                    ? "AI credit used up · notes on your saved rules still save"
                    : `AI credit running low · ${formatDollars(credit.left)} left`}
                </span>
              </div>
            </div>
          )}
          <Composer
            email={email}
            disabled={false}
            streaming={streaming}
            onSend={sendMessage}
            onStop={() => stopRef.current?.()}
          />
        </div>
      </div>
    </div>
  );
}

/** Chat | Overview in the top bar, labeled, each half 44 pt tall to tap. The selected pill slides across
 * with a slight spring and stretches as it moves, like iOS's Liquid Glass. */
function ViewSwitch({
  view,
  onPick,
}: {
  view: "chat" | "dashboard";
  onPick: (v: "chat" | "dashboard") => void;
}) {
  const tabs = [
    { id: "chat", label: "Chat" },
    { id: "dashboard", label: "Overview" },
  ] as const;
  const pill = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Stretch while it moves, then settle (scale is separate from the slide, so they combine).
    pill.current?.animate(
      [
        { scale: "1 1" },
        { scale: "1.16 0.9", offset: 0.35 },
        { scale: "0.97 1.03", offset: 0.7 },
        { scale: "1 1" },
      ],
      { duration: 480, easing: "ease-out" },
    );
  }, [view]);
  return (
    <div
      role="tablist"
      aria-label="View"
      className="glass pointer-events-auto relative grid shrink-0 grid-cols-2 rounded-full p-[3px] shadow-sm active:scale-[1.03] motion-safe:transition-transform motion-safe:duration-200"
    >
      <span
        ref={pill}
        aria-hidden
        className="seg-on absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-full motion-safe:transition-[translate] motion-safe:duration-[480ms] motion-safe:ease-[cubic-bezier(0.34,1.4,0.5,1)]"
        style={{ translate: view === "dashboard" ? "100% 0" : "0 0" }}
      />
      {tabs.map((t) => {
        const on = view === t.id;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={on}
            onClick={() => onPick(t.id)}
            className={`relative h-[38px] w-[5.75rem] rounded-full text-[15px] font-semibold motion-safe:transition-colors motion-safe:duration-300 ${
              on ? "text-foreground" : "text-subtle hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/** In a friend's menu: their own plan, prepaid credit left or Unlimited (never anyone else's). */
function CreditBox({ credit }: { credit: CreditStatus }) {
  return (
    <div className="mx-1 mb-1 rounded-xl bg-muted px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-subtle">AI credit</span>
        <span
          className={`text-base font-bold tabular-nums ${
            credit.left !== null && credit.left < credit.low
              ? "text-[#9a6a00] dark:text-status-warning"
              : ""
          }`}
        >
          {credit.left === null
            ? "Unlimited"
            : `${formatDollars(credit.left)} left`}
        </span>
      </div>
      {credit.left !== null && (
        // Prepaid: what's left is what matters (credit carries over; nothing resets monthly).
        <div className="mt-1 text-xs text-subtle">
          Notes on your saved rules are free
        </div>
      )}
    </div>
  );
}

/**
 * In the menu: connect Google Calendar, or turn using it off and on. Nothing until the start-up data says
 * whether it is connected.
 */
function CalendarItem({
  connected,
  on,
  onChange,
  onAuthLost,
}: {
  connected?: boolean;
  on: boolean;
  onChange: (on: boolean) => void;
  onAuthLost: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (connected === undefined) return null;
  if (!connected)
    return (
      <form action={connectCalendar}>
        <button
          type="submit"
          className="w-full rounded-lg px-3 py-3 text-left hover:bg-muted active:bg-muted"
        >
          Connect Google Calendar
          <span className="mt-1 block text-xs text-subtle">
            Read only. Events near the dates you ask about are sent to Claude to
            answer you.
          </span>
        </button>
      </form>
    );

  async function turn(next: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      if (res.status === 401) return onAuthLost();
      if (!res.ok) throw new Error();
      onChange(next);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="px-3 pt-1 pb-2">
      <div className="flex items-center justify-between gap-2">
        <span>Google Calendar</span>
        <button
          className="hover-dim -mr-2 min-h-11 shrink-0 px-2 font-medium text-accent disabled:opacity-60"
          disabled={busy}
          onClick={() => void turn(!on)}
        >
          {on ? "Turn off" : "Turn on"}
        </button>
      </div>
      <div className="text-xs text-subtle">
        {failed ? (
          <span className="text-danger">
            Couldn&apos;t save that. Try again.
          </span>
        ) : on ? (
          "On. Read only, to help answer you."
        ) : (
          <>
            Off: your events aren&apos;t read.{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Remove Google&apos;s permission
            </a>{" "}
            too (you&apos;d sign in again for your sheet).
          </>
        )}
      </div>
    </div>
  );
}

function Notice({
  children,
  tone = "info",
}: {
  children: React.ReactNode;
  tone?: "info" | "warn";
}) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 text-sm ${
        tone === "warn"
          ? "border-danger/40 text-danger"
          : "border-border bg-surface text-subtle"
      }`}
    >
      {children}
    </div>
  );
}

function EmptyState({
  name,
  onPick,
}: {
  name: string;
  onPick: (text: string) => void;
}) {
  const first = name.split(" ")[0];
  return (
    <div className="flex flex-col items-center pt-16 text-center">
      <h2 className="text-2xl font-semibold">สวัสดี {first}</h2>
      <p className="mt-2 text-subtle">
        พิมพ์รายจ่ายหรือถามเรื่องเงินได้เลย · Type an expense or ask anything.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="hover-lift rounded-full border border-border bg-surface px-4 py-2 text-sm active:scale-[0.98]"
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
  read_calendar: "Checking your calendar…",
  forecast_month: "Working out the month…",
  save_rule: "Learning that…",
  save_memory: "Remembering…",
  import_statement: "Checking for duplicates and saving…",
  resolve_review: "Saving your answer…",
  decide_matches: "Comparing with your notes…",
  set_budget: "Saving the budget…",
  record_shared: "Noting who owes what…",
  settle_shared: "Settling up…",
  show_chart: "Adding up…",
  save_account: "Saving the account…",
  save_person: "Remembering who that is…",
  read_reviews: "Reading your To review list…",
  look_into: "Looking through your records…",
  work_list: "Keeping your place…",
  for_now: "Noting that for now…",
  rename_merchant: "Fixing the name…",
  edit_category: "Updating your categories…",
  switch_rule: "Updating the rule…",
  close_account: "Updating the account…",
  rename_account: "Renaming the account…",
  delete_rows: "Deleting…",
};

function Message({
  message,
  live,
  streaming,
  onRetry,
  canRetry,
}: {
  message: ChatMessage;
  live: boolean; // this reply is still streaming
  streaming: boolean;
  onRetry: () => void;
  canRetry: boolean;
}) {
  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1.5">
        {message.files && <SentFiles files={message.files} />}
        {!(
          message.files?.length &&
          message.content === defaultFileText(message.files)
        ) && (
          <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-4 py-2.5">
            {message.content}
          </div>
        )}
      </div>
    );
  }
  const saved = (message.receipts?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-2">
      {((message.steps?.length ?? 0) > 0 || !!message.cost) && (
        <Steps steps={message.steps ?? []} live={live} cost={message.cost} />
      )}
      {/* What was saved comes first: it happened during the steps. The text, often a question, comes last,
          right above the text box. */}
      {saved && <SavedList receipts={message.receipts!} />}
      {message.notes && message.notes.length > 0 && (
        <div className="flex flex-col gap-0.5 px-1 text-xs text-subtle">
          {message.notes.map((n, i) => (
            <div key={i}>
              {n.startsWith("Matched:") ? `↔ ${n.slice(9)}` : `✓ ${n}`}
            </div>
          ))}
        </div>
      )}
      {message.content && (
        <div className="reply">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {message.content}
          </ReactMarkdown>
        </div>
      )}
      {live && (message.status || !message.content) && (
        <div
          className="flex items-center gap-2 py-1 text-sm text-subtle"
          aria-live="polite"
        >
          <span className="flex gap-1">
            <span className="typing-dot">●</span>
            <span className="typing-dot [animation-delay:0.2s]">●</span>
            <span className="typing-dot [animation-delay:0.4s]">●</span>
          </span>
          {message.status && (
            <span>
              {message.status.startsWith("progress:")
                ? message.status.slice("progress:".length)
                : (STATUS_TEXT[message.status] ?? "Working…")}
            </span>
          )}
        </div>
      )}
      {message.cards?.map((c, i) => (
        <ChatCard key={i} card={c} />
      ))}
      {message.route === "rule" && (
        <div className="text-xs text-subtle">⚡ saved rule, no AI used</div>
      )}
      {message.saveError && (
        <div className="text-sm text-danger">{message.saveError}</div>
      )}
      {message.error && (
        <div className="flex items-center gap-3 text-sm text-danger">
          <span>{message.error}</span>
          {/* No retry once something was saved: it would record it twice. */}
          {!streaming && !saved && !canRetry && (
            <span className="text-subtle">Attach it again to retry.</span>
          )}
          {!streaming && !saved && canRetry && (
            <button className="hover-dim underline" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What the AI thought and did: open while the reply is coming (a tap folds it), one line once it's done. */
function Steps({
  steps,
  live,
  cost,
}: {
  steps: Step[];
  live: boolean;
  cost?: number;
}) {
  // Open while the reply is coming, folded when done; the user's tap wins either way.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? live;
  const tools = steps.filter((s) => s.kind === "tool").length;
  const thought = steps.some((s) => s.kind === "thinking" && s.text.trim());
  const summary = [
    thought ? "Thought" : "",
    tools ? `${tools} step${tools === 1 ? "" : "s"}` : "",
    cost ? formatUsd(cost) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (!summary && !live) return null;
  return (
    <div className="flex flex-col gap-1 text-xs text-subtle">
      <button
        className="hover-dim -my-2 flex items-center gap-1 self-start py-3 pr-3"
        aria-expanded={open}
        onClick={() => setChoice(!open)}
      >
        <span
          aria-hidden
          className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}
        >
          ▸
        </span>
        {live ? `Working${summary ? ` · ${summary}` : ""}` : summary}
      </button>
      {open && (
        <ol
          className="flex flex-col gap-1 border-l-2 border-border pl-3"
          aria-live={live ? "polite" : undefined}
        >
          {steps.map((s, i) =>
            s.kind === "thinking" ? (
              s.text.trim() && (
                <li key={i} className="whitespace-pre-wrap italic">
                  💭 {s.text.trim()}
                </li>
              )
            ) : (
              // A call that didn't work is usually the AI checking or trying another way, not an error:
              // the reply and the saved records say what really happened.
              <li key={i} className={s.ok ? "" : "opacity-70"}>
                {s.ok ? "✓" : "↺"} {s.text}
              </li>
            ),
          )}
        </ol>
      )}
    </div>
  );
}

/** Saved items as one box. One item: just the row. Up to 3: open. More (a statement): one line until tapped. */
const OPEN_UP_TO = 3;
function SavedList({ receipts }: { receipts: Receipt[] }) {
  const [open, setOpen] = useState(receipts.length <= OPEN_UP_TO);
  if (receipts.length === 1) return <ReceiptCard receipt={receipts[0]} />;
  const count = (a: Receipt["action"][]) =>
    receipts.filter((r) => a.includes(r.action)).length;
  const parts = [
    [count(["added"]), "added"],
    [count(["updated"]), "updated"],
    [count(["linked"]), "matched"],
    [count(["voided", "deleted"]), "removed"],
  ]
    .filter(([n]) => n)
    .map(([n, w]) => `${n} ${w}`);
  const title =
    parts.length === 1 && count(["added"]) === receipts.length
      ? `Saved ${receipts.length}`
      : parts.join(" · ");
  const spent = receipts
    .filter((r) => r.action === "added" && r.type === "expense")
    .reduce((t, r) => t + r.amount, 0);
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface text-sm">
      <button
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted active:bg-muted"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
          ✓
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {spent > 0 && (
          <span className="shrink-0 text-subtle tabular-nums">
            −฿{baht(spent)}
          </span>
        )}
        <svg
          viewBox="0 0 24 24"
          aria-hidden
          className={`size-4 shrink-0 text-subtle motion-safe:transition-transform motion-safe:duration-200 ${open ? "rotate-180" : ""}`}
        >
          <path
            d="m6 9 6 6 6-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {/* Slides open and closed (the grid row goes from 0 to its full height). */}
      <div
        className={`grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="min-h-0 overflow-hidden" inert={!open}>
          <div className="flex flex-col divide-y divide-border border-t border-border">
            {receipts.map((r) => (
              <ReceiptCard key={r.id} receipt={r} plain />
            ))}
          </div>
          {receipts.length > 6 && (
            <button
              className="w-full border-t border-border py-2 text-center text-subtle hover:bg-muted active:bg-muted"
              onClick={() => setOpen(false)}
            >
              Hide
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ReceiptCard({
  receipt: r,
  plain,
}: {
  receipt: Receipt;
  plain?: boolean; // a row inside SavedList: no box of its own
}) {
  const voided = r.action === "voided" || r.action === "deleted";
  const sign = r.type === "income" ? "+" : "−";
  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Bangkok",
  });
  const when =
    r.date === today
      ? "Today"
      : new Date(`${r.date}T00:00:00`).toLocaleDateString("th-TH", {
          day: "numeric",
          month: "short",
        });
  return (
    <div
      className={`flex items-center gap-3 px-3 py-2 text-sm ${plain ? "" : "rounded-2xl border border-border bg-surface"} ${voided ? "opacity-60" : ""}`}
    >
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-full ${voided ? "bg-muted text-subtle" : "bg-accent text-accent-foreground"}`}
      >
        {voided ? "×" : "✓"}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`truncate font-medium ${voided ? "line-through" : ""}`}>
          {r.label || r.category}
        </div>
        <div className="text-xs break-words text-subtle">
          {[
            r.subcategory ? `${r.category} · ${r.subcategory}` : r.category,
            r.account,
            when,
            r.action === "updated"
              ? "updated"
              : r.action === "linked"
                ? "matched statement"
                : r.action === "deleted"
                  ? "deleted"
                  : voided
                    ? "cancelled"
                    : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
      <div
        className={`shrink-0 font-semibold tabular-nums ${voided ? "line-through" : ""} ${r.type === "income" ? "text-accent" : ""}`}
      >
        {sign}฿{r.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}
      </div>
    </div>
  );
}

type Image = NonNullable<Attachments["images"]>[number];

type Pending =
  | {
      id: string;
      kind: "photo";
      name: string;
      preview: string;
      image?: Image;
      error?: string;
    }
  | {
      id: string;
      kind: "statement";
      name: string;
      file: File;
      statement?: Statement;
      cover?: Blob; // the first page, small
      password?: "needed" | "wrong";
      busy?: boolean;
      error?: string;
    };

const sentFile = ({ kind, name, id }: Pending): SentFile => ({
  kind,
  name,
  id,
});

function defaultFileText(files: SentFile[]): string {
  if (files.some((f) => f.kind === "statement")) return "Import this statement";
  return files.length > 1 ? "Record these photos" : "Record this photo";
}

function Composer({
  email,
  disabled,
  streaming,
  onSend,
  onStop,
}: {
  email: string;
  disabled: boolean;
  streaming: boolean;
  onSend: (text: string, extra?: ToSend) => void;
  onStop: () => void;
}) {
  // Starts from what was typed last time but not sent (kept on the phone as you type).
  const [text, setText] = useState(() => loadDraft(email));
  useEffect(() => saveDraft(email, text), [email, text]);
  const [pending, setPending] = useState<Pending[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState("");
  const [dragging, setDragging] = useState(false);

  // A short message under the text box (e.g. a pasted file the app can't use); goes away by itself.
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(""), 5000);
    return () => clearTimeout(t);
  }, [hint]);

  // Grow with the text, up to about 6 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const patch = (id: string, change: Partial<Pending>) =>
    setPending((list) =>
      list.map((p) => (p.id === id ? ({ ...p, ...change } as Pending) : p)),
    );

  async function openStatement(id: string, file: File, password?: string) {
    patch(id, { busy: true, error: undefined });
    try {
      const { statement, cover } = await readStatement(file, password);
      // The same file picked twice (perhaps under another name): one is enough.
      setPending((list) =>
        list.some(
          (p) =>
            p.kind === "statement" &&
            p.id !== id &&
            p.statement?.fileHash === statement.fileHash,
        )
          ? list.filter((p) => p.id !== id)
          : list,
      );
      patch(id, { statement, cover, password: undefined, busy: false });
    } catch (err) {
      if (err instanceof PdfPasswordError)
        patch(id, { password: err.wrong ? "wrong" : "needed", busy: false });
      else {
        const message = (err as Error).message;
        patch(id, { error: message, busy: false });
        reportError({ kind: "attach", message });
      }
    }
  }

  /** Adds photos and PDFs from 📎, paste or drop; says so when some files can't be used. */
  function addFiles(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    const usable = files.filter((f) => isPdf(f) || f.type.startsWith("image/"));
    if (usable.length < files.length)
      setHint("Only photos and PDF statements can be added.");
    const added = (kind: Pending["kind"]) =>
      pending.filter((p) => p.kind === kind).length;
    let photosLeft = MAX_IMAGES - added("photo");
    let statementsLeft = MAX_STATEMENTS - added("statement");
    for (const file of usable) {
      const id = newId();
      if (isPdf(file)) {
        if (statementsLeft-- <= 0) {
          setHint(`Up to ${MAX_STATEMENTS} statements at a time.`);
          continue;
        }
        setPending((p) => [
          ...p,
          { id, kind: "statement", name: file.name, file, busy: true },
        ]);
        void openStatement(id, file);
      } else {
        if (photosLeft-- <= 0) {
          setHint(`Up to ${MAX_IMAGES} photos at a time.`);
          continue;
        }
        const preview = URL.createObjectURL(file);
        const photo: Pending = {
          id,
          kind: "photo",
          name: file.name || "photo",
          preview,
        };
        setPending((p) => [...p, photo]);
        shrinkImage(file).then(
          (image) => patch(id, { image }),
          (err: Error) => {
            patch(id, { error: err.message });
            reportError({ kind: "attach", message: err.message });
          },
        );
      }
    }
  }

  // Paste a photo or PDF into the text box (text pastes as usual).
  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    } else if (e.clipboardData.types.includes("Files")) {
      // iPhone sometimes gives a copied file only as its name.
      e.preventDefault();
      setHint("That file can't be pasted here. Use 📎 to add it.");
    }
  }

  // Drop photos or PDFs anywhere on the chat (computer). Set up once; the latest values come from refs.
  const dropTo = useRef({ addFiles, disabled });
  useEffect(() => {
    dropTo.current = { addFiles, disabled };
  });
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) =>
      e.dataTransfer?.types.includes("Files") ?? false;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault(); // allows the drop
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (!dropTo.current.disabled)
        dropTo.current.addFiles(e.dataTransfer?.files ?? null);
    };
    document.addEventListener("dragenter", enter);
    document.addEventListener("dragleave", leave);
    document.addEventListener("dragover", over);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragenter", enter);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("dragover", over);
      document.removeEventListener("drop", drop);
    };
  }, []);

  function remove(id: string) {
    setPending((list) => {
      const p = list.find((x) => x.id === id);
      if (p?.kind === "photo") URL.revokeObjectURL(p.preview);
      return list.filter((x) => x.id !== id);
    });
  }

  const ready = pending.every((p) =>
    p.kind === "photo" ? p.image && !p.error : p.statement,
  );
  const images = pending.flatMap((p) =>
    p.kind === "photo" && p.image ? [p.image] : [],
  );
  const statements = pending.flatMap((p) =>
    p.kind === "statement" && p.statement
      ? [{ statement: p.statement, file: sentFile(p) }]
      : [],
  );
  const fits = picturesFit(
    images,
    statements.map((s) => s.statement),
  );
  const canSend =
    !streaming &&
    ready &&
    fits &&
    (text.trim().length > 0 || pending.length > 0);

  function submit() {
    if (!canSend) return;
    if (pending.length) {
      // Before the message shows, so its pictures know to wait for these copies.
      for (const p of pending) {
        if (p.kind === "statement")
          void keepFile(email, p.id, () => ({ thumb: p.cover, full: p.file }));
        else if (p.image) {
          const full = imageToBlob(p.image);
          void keepFile(email, p.id, async () => ({
            thumb: await makeThumb(full).catch(() => undefined),
            full,
          }));
        }
      }
      onSend(text, {
        images,
        photos: pending.filter((p) => p.kind === "photo").map(sentFile),
        statements,
      });
      pending.forEach(
        (p) => p.kind === "photo" && URL.revokeObjectURL(p.preview),
      );
      setPending([]);
    } else {
      onSend(text);
    }
    setText("");
  }

  return (
    <div className="composer pointer-events-auto px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {hint && (
        <p
          className="glass mx-auto mb-1.5 w-fit max-w-2xl rounded-full px-3 py-1 text-xs text-subtle"
          role="status"
        >
          {hint}
        </p>
      )}
      {!fits && (
        <p
          className="glass mx-auto mb-1.5 w-fit max-w-2xl rounded-full px-3 py-1 text-xs text-danger"
          role="status"
        >
          Too big to send together. Remove a photo.
        </p>
      )}
      <div
        className={`composer-box glass mx-auto max-w-2xl rounded-[28px] p-1.5 ${dragging ? "ring-2 ring-accent/40" : ""}`}
      >
        {pending.length > 0 && (
          <div className="flex max-h-[40dvh] flex-wrap gap-1.5 overflow-y-auto pb-1.5">
            {pending.map((p) =>
              p.kind === "photo" ? (
                <div
                  key={p.id}
                  className="relative size-20 overflow-hidden rounded-2xl bg-muted"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob: URL) */}
                  <img
                    src={p.preview}
                    alt={p.name}
                    className={`size-full object-cover ${p.image ? "" : "opacity-50"}`}
                  />
                  {p.error && (
                    <span className="absolute inset-x-0 bottom-0 bg-danger px-1 text-[10px] text-white">
                      Can&apos;t read
                    </span>
                  )}
                  <RemoveButton onClick={() => remove(p.id)} />
                </div>
              ) : (
                <StatementChip
                  key={p.id}
                  pending={p}
                  onPassword={(pw) => openStatement(p.id, p.file, pw)}
                  onRemove={() => remove(p.id)}
                />
              ),
            )}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            hidden
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={disabled || streaming}
            aria-label="Attach slip photos or PDF statements"
            title="Slip / receipt photos, or PDF statements"
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-subtle hover:bg-muted disabled:opacity-30"
          >
            <PaperclipIcon />
          </button>
          <div className="relative min-w-0 flex-1">
            {!text && (
              <span
                aria-hidden
                className="composer-hint pointer-events-none absolute inset-x-1 top-1/2 -translate-y-1/2 truncate text-subtle"
              >
                {pending.length
                  ? "Add a note (optional)"
                  : "ข้าว 60 … or ask anything"}
              </span>
            )}
            <textarea
              ref={ref}
              rows={1}
              value={text}
              disabled={disabled}
              onChange={(e) => setText(e.target.value)}
              onPaste={onPaste}
              onKeyDown={(e) => {
                // Enter sends on a computer; on a phone Enter makes a new line. Never send mid-IME (Thai input).
                const touch = window.matchMedia("(pointer: coarse)").matches;
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !touch &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  submit();
                }
              }}
              aria-label={pending.length ? "Add a note (optional)" : "Message"}
              className="composer-input block max-h-40 w-full resize-none bg-transparent px-1 outline-none"
            />
          </div>
          {streaming ? (
            <button
              onClick={onStop}
              aria-label="Stop"
              className="hover-fill flex size-11 shrink-0 items-center justify-center rounded-full bg-foreground text-background"
            >
              <span className="size-3 rounded-sm bg-background" />
            </button>
          ) : (
            <button
              onClick={submit}
              disabled={!canSend}
              aria-label="Send"
              className="hover-fill flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-30"
            >
              <ArrowUpIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function StatementChip({
  pending: p,
  onPassword,
  onRemove,
}: {
  pending: Extract<Pending, { kind: "statement" }>;
  onPassword: (password: string) => void;
  onRemove: () => void;
}) {
  const [cover, setCover] = useState<string>();
  useEffect(() => {
    if (!p.cover) return;
    const url = URL.createObjectURL(p.cover);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address must be made and dropped together
    setCover(url);
    return () => URL.revokeObjectURL(url);
  }, [p.cover]);
  const pages = p.statement?.pageCount;
  return (
    <div className="relative flex w-full flex-col gap-2 rounded-[22px] bg-muted p-2 text-sm">
      <div className="flex items-center gap-3 pr-8">
        <PageThumb url={cover} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{p.name}</div>
          <div className="text-xs text-subtle">
            {p.busy
              ? "Opening…"
              : pages
                ? `PDF · ${pages} page${pages > 1 ? "s" : ""}`
                : p.password
                  ? "PDF · locked"
                  : "PDF"}
          </div>
        </div>
      </div>
      {p.error && <div className="text-danger">{p.error}</div>}
      {p.password && !p.busy && (
        <PdfPasswordForm
          wrong={p.password === "wrong"}
          onPassword={onPassword}
        />
      )}
      <RemoveButton onClick={onRemove} />
    </div>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label="Remove"
      onMouseDown={keepKeyboard}
      className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-foreground/70 text-xs text-background hover:bg-foreground before:absolute before:-inset-3 before:content-['']"
    >
      ×
    </button>
  );
}

function PaperclipIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden
    >
      <path
        d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.3 3.3 0 014.7 4.7l-8.6 8.6a1.7 1.7 0 01-2.4-2.4l7.9-7.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ArrowUpIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      aria-hidden
    >
      <path
        d="M12 19V5M5 12l7-7 7 7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SheetIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden
    >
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

/** What a message adds to the history sent to the AI ('' = nothing: a failed reply with nothing saved). */
function forHistory(m: ChatMessage): {
  role: ChatMessage["role"];
  content: string;
  laterPart: boolean;
} {
  return {
    role: m.role,
    content: !m.error || m.receipts?.length ? contentForHistory(m) : "",
    // A later part of a statement: folded into the first part's reply (chats from before `part` by its text).
    laterPart:
      m.role === "user" &&
      ((m.part?.index ?? 0) > 1 ||
        /^Statement part \d+ of \d+$/.test(m.content)),
  };
}

/** Above it: messages no longer sent to the AI (the sheet still is). */
function ContextDivider() {
  return (
    <div
      className="my-4 flex items-center gap-2 text-xs text-subtle"
      role="separator"
    >
      <span className="h-px flex-1 bg-border" />
      <span className="max-w-[80%] text-center">
        Older messages aren&apos;t sent to the AI · what&apos;s saved in your
        sheet still counts
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

const isPdf = (f: File) =>
  f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");

/** The local day of a time ("2026-12-20"), to put a divider where the day changes. */
function dayOf(at?: number): string {
  if (!at) return "";
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday", "Sat 19 Dec", or with the year when it isn't this year. */
function DayDivider({ at }: { at: number }) {
  const d = new Date(at);
  const now = new Date();
  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();
  const label =
    dayOf(at) === dayOf(now.getTime())
      ? "Today"
      : dayOf(at) === dayOf(yesterday)
        ? "Yesterday"
        : d.toLocaleDateString("en-GB", {
            weekday: "short",
            day: "numeric",
            month: "short",
            ...(d.getFullYear() === now.getFullYear()
              ? {}
              : { year: "numeric" }),
          });
  return (
    <div className="my-3 flex justify-center">
      <span className="rounded-full bg-muted px-3 py-0.5 text-xs text-subtle">
        {label}
      </span>
    </div>
  );
}

/** Markdown to the plain text people expect to paste: no ** or # marks, links as their words. */
function plainText(md: string) {
  return md
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .trim();
}

/** A small "15:33" under a message, with a button that copies the whole message (like native chat apps:
 * on the web, long-press only picks a word). */
function MessageTime({
  at,
  mine,
  text,
}: {
  at: number;
  mine: boolean;
  text?: string;
}) {
  const [copied, setCopied] = useState(false);
  const time = new Date(at).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText(text ?? ""));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked: nothing to show
    }
  };
  return (
    <div
      className={`-mt-4 flex items-center gap-1 text-xs text-subtle/80 ${mine ? "flex-row-reverse" : ""}`}
    >
      <span>{time}</span>
      {text?.trim() && (
        <button
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy message"}
          className="hover-dim relative flex h-5 items-center gap-1 px-1 before:absolute before:-inset-x-3 before:-top-1.5 before:-bottom-[18px] before:content-['']"
        >
          {copied ? (
            <>
              <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
                <path
                  d="m5 12.5 4.5 4.5L19 7.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Copied</span>
            </>
          ) : (
            <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
              <rect
                x="8.5"
                y="8.5"
                width="11"
                height="11"
                rx="2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
              />
              <path
                d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
          )}
        </button>
      )}
    </div>
  );
}
