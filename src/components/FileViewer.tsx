"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PdfPasswordForm } from "@/components/PdfPasswordForm";
import { flyIn, flyOut, tileOf } from "@/components/fly";
import { useDragToClose } from "@/components/useDragToClose";
import { usePinchZoom } from "@/components/usePinchZoom";
import type { SentFile } from "@/lib/client/chat-store";
import { loadFile } from "@/lib/client/file-store";
import { PdfPasswordError, pdfPages } from "@/lib/client/files";

const GLASS =
  "border border-white/15 bg-black/50 text-white backdrop-blur-xl backdrop-saturate-150";

/**
 * Full screen, like the phone's own photo viewer: swipe sideways between the photos of a message, down to
 * close; pinch or double-tap to zoom; a tap hides the buttons. One PDF scrolls through its pages.
 * A native dialog: Esc and Android's back close it, and nothing behind it can be tapped.
 */
export function FileViewer({
  files,
  start,
  onClose,
}: {
  files: SentFile[];
  start: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(start);
  const [bare, setBare] = useState(false); // the buttons are hidden
  const [page, setPage] = useState({ at: 1, count: 0 });
  const leaving = useRef(false);
  const close = async (ms?: number) => {
    if (!track.current || !shade.current || leaving.current) return;
    leaving.current = true;
    setBare(true);
    const zoomed = track.current.children[at]?.hasAttribute("data-zoomed");
    await flyOut(
      track.current,
      shade.current,
      zoomed ? null : tileOf(files[at].id),
      ms,
    );
    ref.current?.close();
  };
  useDragToClose(track, shade, (ms) => void close(ms));

  useLayoutEffect(() => {
    // No close() on the way out: leaving the page closes it, and its close event would call onClose again.
    if (!ref.current?.open) ref.current?.showModal();
    ref.current?.focus(); // not the ✕, which the browser picks: it would show the green keyboard ring
    const el = track.current;
    if (!el || !shade.current) return;
    el.scrollLeft = start * el.clientWidth;
    flyIn(el, shade.current, tileOf(files[start].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);

  const go = (to: number) => {
    const el = track.current;
    if (!el || to < 0 || to >= files.length) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      left: to * el.clientWidth,
      behavior: calm ? "auto" : "smooth",
    });
  };
  const statement = files[0].kind === "statement";
  const fade = `transition-opacity duration-200 ${bare ? "pointer-events-none opacity-0" : ""}`;
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault(); // Esc, Android's back: the same way out as ✕
        void close();
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement) return;
        if (e.key === "ArrowLeft") go(at - 1);
        if (e.key === "ArrowRight") go(at + 1);
      }}
      aria-label={files[at].name}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent text-white outline-none backdrop:bg-transparent"
    >
      <div
        ref={shade}
        className={`absolute inset-0 will-change-[opacity] ${statement ? "bg-[#1c1c1e]" : "bg-black"}`}
      />
      <div
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAt(
            Math.min(
              files.length - 1,
              Math.max(0, Math.round(el.scrollLeft / el.clientWidth)),
            ),
          );
        }}
        className="absolute inset-0 flex will-change-transform snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-contain [scrollbar-width:none]"
      >
        {files.map((f, i) =>
          f.kind === "statement" ? (
            <Pdf
              key={f.id}
              file={f}
              onTap={() => setBare((b) => !b)}
              onPage={setPage}
            />
          ) : (
            <Photo
              key={f.id}
              file={f}
              near={Math.abs(i - at) <= 1}
              active={i === at}
              onTap={() => setBare((b) => !b)}
            />
          ),
        )}
      </div>

      <div
        className={`fade-in pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] ${fade}`}
      >
        <button
          type="button"
          onClick={() => void close()}
          aria-label="Close"
          className={`${GLASS} flex size-11 shrink-0 items-center justify-center rounded-full ${bare ? "" : "pointer-events-auto"}`}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
        <div className="flex min-w-0 flex-1 justify-center">
          {(statement || files.length > 1) && (
            <span
              className={`${GLASS} truncate rounded-full px-4 py-1.5 text-sm`}
            >
              {statement ? files[0].name : `${at + 1} of ${files.length}`}
            </span>
          )}
        </div>
        {/* As wide as the close button, so the title is in the middle. */}
        <span className="size-11 shrink-0" />
      </div>

      {statement && page.count > 1 && (
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex justify-center ${fade}`}
        >
          <span
            className={`${GLASS} rounded-full px-4 py-1.5 text-sm tabular-nums`}
          >
            Page {page.at} of {page.count}
          </span>
        </div>
      )}
      {/* With a mouse there is no swipe. */}
      {files.length > 1 &&
        ([-1, 1] as const).map((by) => (
          <button
            key={by}
            type="button"
            onClick={() => go(at + by)}
            aria-label={by < 0 ? "Previous photo" : "Next photo"}
            className={`${GLASS} ${fade} fade-in absolute top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full pointer-fine:flex ${
              by < 0 ? "left-3" : "right-3"
            } ${files[at + by] ? "" : "invisible"}`}
          >
            <svg
              viewBox="0 0 24 24"
              className={`size-5 ${by > 0 ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        ))}
    </dialog>
  );
}

function Photo({
  file,
  near,
  active,
  onTap,
}: {
  file: SentFile;
  near: boolean; // on screen or next to it: load it
  active: boolean;
  onTap: () => void;
}) {
  const { scroller, content, zoomed, reset } = usePinchZoom(onTap);
  const [url, setUrl] = useState("");
  const [gone, setGone] = useState(false);
  const [thumb] = useState(() => tileOf(file.id)?.querySelector("img")?.src);
  const id = file.id!;
  useEffect(() => {
    if (!near) return;
    let left = false;
    let made = "";
    void loadFile(id).then((kept) => {
      if (left) return;
      if (!kept) return setGone(true);
      made = URL.createObjectURL(kept.full);
      setUrl(made);
    });
    return () => {
      left = true;
      setUrl("");
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, near]);
  // Swiped away: back to normal size for next time.
  useEffect(() => {
    if (!active) reset.current();
  }, [active, reset]);
  return (
    // At normal size a finger moves sideways to the next photo (the browser) or down to close (ours).
    <div
      ref={scroller}
      data-zoomed={zoomed || undefined}
      className={`size-full shrink-0 snap-center snap-always [scrollbar-width:none] ${
        zoomed
          ? "touch-pan-x touch-pan-y overflow-auto overscroll-contain"
          : "touch-pan-x overflow-hidden"
      }`}
    >
      <div
        ref={content}
        className="relative flex h-[calc(100%*var(--zoom,1))] w-[calc(100%*var(--zoom,1))] items-center justify-center"
      >
        {/* The chat's small picture is there at once; the sharp one covers it when it is ready. */}
        {[thumb, url].map(
          (src, i) =>
            src && (
              // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
              <img
                key={i}
                src={src}
                alt={i || !url ? file.name : ""}
                decoding={i ? "async" : "sync"}
                draggable={false}
                className="absolute inset-0 size-full object-contain"
              />
            ),
        )}
        {gone && <Gone />}
      </div>
    </div>
  );
}

const Gone = () => (
  <p className="p-6 text-center text-sm text-white/70">
    The copy on this phone is gone.
  </p>
);

function Pdf({
  file,
  onTap,
  onPage,
}: {
  file: SentFile;
  onTap: () => void;
  onPage: (p: { at: number; count: number }) => void;
}) {
  const { scroller, content, zoomed } = usePinchZoom(onTap);
  const [pages, setPages] = useState<string[]>([]);
  const [count, setCount] = useState(0);
  const [password, setPassword] = useState<{ text: string }>(); // a new object per try, so the same one can be tried again
  const [ask, setAsk] = useState<"needed" | "wrong" | null>(null);
  const [error, setError] = useState("");
  const [thumb] = useState(() => tileOf(file.id)?.querySelector("img")?.src);
  const id = file.id!;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const urls: string[] = [];
    void (async () => {
      try {
        const kept = await loadFile(id);
        if (signal.aborted) return;
        if (!kept) throw new Error("The copy on this phone is gone.");
        for await (const page of pdfPages(kept.full, password?.text, signal)) {
          if (signal.aborted) return;
          if (!urls.length) onPage({ at: 1, count: page.pageCount });
          setCount(page.pageCount);
          urls.push(URL.createObjectURL(page.picture));
          setPages([...urls]);
        }
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof PdfPasswordError)
          setAsk(err.wrong ? "wrong" : "needed");
        else setError((err as Error).message);
      }
    })();
    return () => {
      controller.abort();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [id, password, onPage]);

  const loading = !ask && !error && (!pages.length || pages.length < count);
  return (
    <div
      ref={scroller}
      data-zoomed={zoomed || undefined}
      onScroll={(e) => {
        // The page in the middle of the screen.
        const box = e.currentTarget.getBoundingClientRect();
        const middle = box.top + box.height / 2;
        const above = [...(content.current?.children ?? [])].filter(
          (p) => p.getBoundingClientRect().top <= middle,
        ).length;
        onPage({ at: Math.max(1, above), count });
      }}
      className="size-full shrink-0 snap-center touch-pan-x touch-pan-y overflow-auto overscroll-contain pt-[calc(max(0.5rem,env(safe-area-inset-top))+3.25rem)] pb-[calc(max(1rem,env(safe-area-inset-bottom))+3rem)]"
    >
      {/* The space between pages is in %, so it grows with the zoom too. */}
      <div
        ref={content}
        className="mx-auto w-[calc(min(100%,48rem)*var(--zoom,1))]"
      >
        {/* The first page, small, until the sharp one is ready. */}
        {!pages.length && thumb && !ask && !error && (
          // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
          <img src={thumb} alt="" className="block w-full" />
        )}
        {pages.map((url, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
          <img
            key={url}
            src={url}
            alt={`Page ${i + 1}`}
            draggable={false}
            className="block w-full not-first:mt-[2%]"
          />
        ))}
      </div>
      {ask && (
        <div className="mx-auto mt-6 w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-surface p-4 text-sm text-foreground">
          <PdfPasswordForm
            key={ask}
            wrong={ask === "wrong"}
            onPassword={(pw) => {
              setAsk(null);
              setPassword({ text: pw });
            }}
          />
        </div>
      )}
      {error && (
        <p className="p-6 text-center text-sm text-white/70">{error}</p>
      )}
      {loading && (
        <p className="p-6 text-center text-sm text-white/70" role="status">
          Opening…
        </p>
      )}
    </div>
  );
}
