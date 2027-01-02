"use client";

import Image from "next/image";
import Link from "next/link";
import { Suspense, use, useEffect, useState } from "react";
import { browser } from "react-dom";
import { signInWithGoogle } from "@/app/actions";
import { Chat } from "@/components/Chat";
import type { CreditStatus } from "@/lib/credit";
import type { TabCheck } from "@/lib/sheet-schema";
import { APP_NAME } from "@/lib/app-name";

export type Boot = {
  user: { email: string; name: string };
  sheet: {
    spreadsheetId: string;
    url: string;
    created: boolean;
    tabs: TabCheck[];
  };
  credit?: CreditStatus; // missing in a start-up saved by an older version
  calendar?: boolean; // Google Calendar connected (missing in an older start-up too)
  calendarOn?: boolean; // and used for replies (missing: not connected, or couldn't be read)
};

type State =
  | { kind: "loading" }
  | { kind: "signed-out"; message?: string }
  | { kind: "denied" }
  | { kind: "error"; message: string }
  | { kind: "missing"; busy?: boolean }
  | { kind: "ready"; boot: Boot; offline?: boolean };

// The last profile and sheet info, so the chat opens instantly; refreshed every time the app opens.
const BOOT_KEY = "finance-chat:v1:boot";
// Set once this phone has used a sheet (kept after sign-out): then a missing sheet is asked about, not replaced.
const HAD_SHEET_KEY = "finance-chat:v1:had-sheet";

function readCachedBoot(): Boot | null {
  try {
    const raw = localStorage.getItem(BOOT_KEY);
    return raw ? (JSON.parse(raw) as Boot) : null;
  } catch {
    return null;
  }
}

export function forgetCachedBoot() {
  localStorage.removeItem(BOOT_KEY);
}

export function App() {
  return (
    <Suspense fallback={<Splash />}>
      <AppInner />
    </Suspense>
  );
}

function AppInner() {
  // Browser-only: the chat history and cached profile live in localStorage.
  use(
    browser("Chat history and the cached profile are stored in localStorage."),
  );
  const [state, setState] = useState<State>(() => {
    const cached = readCachedBoot();
    return cached ? { kind: "ready", boot: cached } : { kind: "loading" };
  });

  async function boot(opts: { create?: boolean; signal?: AbortSignal } = {}) {
    const params = new URLSearchParams();
    if (localStorage.getItem(HAD_SHEET_KEY)) params.set("had", "1");
    if (opts.create) params.set("create", "1");
    try {
      const res = await fetch(`/api/bootstrap?${params}`, {
        cache: "no-store",
        signal: opts.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (opts.signal?.aborted) return;
      if (res.ok) {
        const boot = data as Boot;
        // Cache without the "just created" flag, so the welcome note shows only once.
        localStorage.setItem(
          BOOT_KEY,
          JSON.stringify({ ...boot, sheet: { ...boot.sheet, created: false } }),
        );
        localStorage.setItem(HAD_SHEET_KEY, "1");
        setState({ kind: "ready", boot });
      } else if (res.status === 401) {
        forgetCachedBoot();
        setState({
          kind: "signed-out",
          message: data.driveMissing
            ? "Please allow Google Drive access and sign in again. Your finance sheet is kept there; the app sees only the files it made."
            : undefined,
        });
      } else if (res.status === 403) {
        forgetCachedBoot();
        setState({ kind: "denied" });
      } else if (res.status === 409 && data.missing) {
        setState({ kind: "missing" });
      } else {
        setState((s) =>
          s.kind === "ready"
            ? s
            : {
                kind: "error",
                message: data.error ?? "Could not load your sheet.",
              },
        );
      }
    } catch {
      if (opts.signal?.aborted) return;
      setState((s) =>
        s.kind === "ready"
          ? { ...s, offline: true }
          : { kind: "error", message: "No connection." },
      );
    }
  }

  // iPhone Safari shows the pressed look of buttons (:active) only when the page listens for touches.
  // Without this, nothing reacts until the finger lifts, and the app feels unresponsive.
  useEffect(() => {
    const noop = () => {};
    document.addEventListener("touchstart", noop, { passive: true });
    return () => document.removeEventListener("touchstart", noop);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once when the app opens
    void boot({ signal: controller.signal });
    return () => controller.abort();
  }, []);

  switch (state.kind) {
    case "loading":
      return <Splash />;
    case "signed-out":
      return <SignIn message={state.message} />;
    case "denied":
      return (
        <SignIn message="This Google account isn't on the list for this app. Ask the owner to add it, or sign in with another account." />
      );
    case "missing":
      return (
        <Centered>
          <Logo />
          <h1 className="mt-6 text-lg font-semibold">
            Your finance sheet can&apos;t be found
          </h1>
          <p className="mt-2 max-w-sm text-sm text-subtle">
            It may be in the trash in Google Drive. Restore it there, then look
            again. Nothing new was created, so your entries aren&apos;t split
            across two sheets.
          </p>
          <div className="mt-6 flex flex-col items-center gap-3">
            <button
              className="hover-fill rounded-full bg-accent px-5 py-2 text-accent-foreground disabled:opacity-60"
              disabled={state.busy}
              onClick={() => {
                setState({ kind: "missing", busy: true });
                void boot();
              }}
            >
              Look again
            </button>
            <a
              className="hover-dim text-sm text-subtle underline"
              href="https://drive.google.com/drive/trash"
              target="_blank"
              rel="noreferrer"
            >
              Open Google Drive trash
            </a>
            <button
              className="hover-dim mt-4 text-sm text-danger underline disabled:opacity-60"
              disabled={state.busy}
              onClick={() => {
                if (
                  !confirm(
                    "Start a new, empty sheet? If you find the old one later, its entries stay there.",
                  )
                )
                  return;
                setState({ kind: "missing", busy: true });
                void boot({ create: true });
              }}
            >
              Start a new sheet instead
            </button>
          </div>
        </Centered>
      );
    case "error":
      return (
        <Centered>
          <p className="text-subtle">{state.message}</p>
          <button
            className="hover-fill mt-4 rounded-full bg-accent px-5 py-2 text-accent-foreground"
            onClick={() => location.reload()}
          >
            Try again
          </button>
        </Centered>
      );
    case "ready":
      return (
        <Chat
          boot={state.boot}
          offline={state.offline}
          onAuthLost={() => {
            forgetCachedBoot();
            setState({ kind: "signed-out", message: "Please sign in again." });
          }}
        />
      );
  }
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex h-dvh flex-col items-center justify-center px-8 text-center">
      {children}
    </main>
  );
}

function Splash() {
  return (
    <Centered>
      <Logo />
    </Centered>
  );
}

function Logo() {
  return (
    <Image
      src="/icon-192.png"
      alt=""
      width={80}
      height={80}
      loading="eager"
      unoptimized
    />
  );
}

function SignIn({ message }: { message?: string }) {
  return (
    <Centered>
      <Logo />
      <h1 className="mt-6 text-2xl font-semibold">{APP_NAME}</h1>
      <p className="mt-2 max-w-xs text-subtle">
        จดรายจ่ายแค่พิมพ์คุยกัน · Track spending by chatting.
        <br />
        Your money data stays in your own Google Sheet.
      </p>
      {message && (
        <p className="mt-4 max-w-xs text-sm text-danger">{message}</p>
      )}
      <form action={signInWithGoogle} className="mt-8">
        <button
          type="submit"
          className="hover-lift flex items-center gap-3 rounded-full border border-border bg-surface px-6 py-3 font-medium shadow-sm active:scale-[0.98]"
        >
          <GoogleMark />
          Sign in with Google
        </button>
      </form>
      <Link
        href="/privacy"
        className="hover-dim mt-4 flex min-h-11 items-center px-4 text-sm text-subtle underline"
      >
        ความเป็นส่วนตัว · Privacy
      </Link>
    </Centered>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}
