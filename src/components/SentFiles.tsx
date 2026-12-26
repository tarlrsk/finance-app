"use client";

import { useEffect, useRef, useState } from "react";
import { usePinchZoom } from "@/components/usePinchZoom";
import type { SentFile } from "@/lib/client/chat-store";
import { loadFile } from "@/lib/client/file-store";
import { PdfPasswordError, pdfPages } from "@/lib/client/files";

/** The photos and statement of a sent message: small pictures from the copies on this phone, tap to open. */
export function SentFiles({ files }: { files: SentFile[] }) {
  const [open, setOpen] = useState<SentFile | null>(null);
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
      {files.map((f, i) =>
        f.id ? (
          <Tile key={f.id} file={f} onOpen={() => setOpen(f)} />
        ) : (
          <NameOnly key={i} file={f} />
        ),
      )}
      {open && <FileViewer file={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** No copy on this phone: an older message, dropped to save space, or storage is blocked. */
function NameOnly({ file }: { file: SentFile }) {
  return (
    <div className="max-w-full truncate rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-subtle">
      {file.kind === "photo" ? "📷" : "📄"} {file.name}
    </div>
  );
}

function Tile({ file, onOpen }: { file: SentFile; onOpen: () => void }) {
  // The size is fixed from the start, so the chat doesn't jump when the picture arrives.
  const [copy, setCopy] = useState<"loading" | "missing" | { url?: string }>(
    "loading",
  );
  const id = file.id!;
  useEffect(() => {
    let gone = false;
    let url: string | undefined;
    void loadFile(id).then((kept) => {
      if (gone) return;
      if (!kept) return setCopy("missing");
      const picture =
        kept.thumb ?? (file.kind === "photo" ? kept.full : undefined);
      url = picture && URL.createObjectURL(picture);
      setCopy({ url });
    });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, file.kind]);

  if (copy === "missing") return <NameOnly file={file} />;
  const url = copy === "loading" ? undefined : copy.url;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={copy === "loading"}
      aria-label={`Open ${file.name}`}
      title={file.name}
      className="hover-lift relative flex h-40 w-28 flex-col overflow-hidden rounded-xl border border-border bg-surface text-left active:scale-[0.98]"
    >
      <span className="flex min-h-0 w-full flex-1 items-center justify-center bg-muted text-3xl">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
          <img
            src={url}
            alt=""
            className={`size-full object-cover ${file.kind === "statement" ? "object-top" : ""}`}
          />
        ) : (
          copy !== "loading" && "📄"
        )}
      </span>
      {file.kind === "statement" && (
        <span className="line-clamp-2 w-full shrink-0 border-t border-border px-2 py-1 text-xs break-all text-subtle">
          {file.name}
        </span>
      )}
    </button>
  );
}

/** Full screen. A native dialog: Esc and Android's back close it, and nothing behind it can be tapped. */
function FileViewer({
  file,
  onClose,
}: {
  file: SentFile;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [password, setPassword] = useState<{ text: string }>(); // a new object per try, so the same one can be tried again
  const [ask, setAsk] = useState<"needed" | "wrong" | null>(null);
  const [error, setError] = useState("");
  const { scroller, content, zoomed, toggle } = usePinchZoom();
  const id = file.id!;

  useEffect(() => {
    // No close() on the way out: leaving the page closes it, and its close event would call onClose again.
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const urls: string[] = [];
    const add = (picture: Blob) => {
      urls.push(URL.createObjectURL(picture));
      setPages([...urls]);
    };
    void (async () => {
      try {
        const kept = await loadFile(id);
        if (signal.aborted) return;
        if (!kept) throw new Error("The copy on this phone is gone.");
        if (file.kind === "photo") return add(kept.full);
        for await (const page of pdfPages(
          kept.full,
          password?.text,
          signal,
        )) {
          if (signal.aborted) return;
          setPageCount(page.pageCount);
          add(page.picture);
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
  }, [id, file.kind, password]);

  const loading =
    !ask && !error && (!pages.length || pages.length < pageCount);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={file.name}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-background text-foreground"
    >
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border pt-[env(safe-area-inset-top)] pr-2 pl-4">
          <div className="min-w-0 flex-1 truncate text-sm">{file.name}</div>
          {pages.length > 0 && (
            <button
              type="button"
              onClick={toggle}
              className="hover-dim min-h-11 px-3 text-sm font-medium text-accent"
            >
              {zoomed ? "Fit" : "Zoom in"}
            </button>
          )}
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-lg hover:bg-muted active:bg-muted"
          >
            ✕
          </button>
        </div>
        {/* One finger scrolls (touch-action); two fingers are handled in usePinchZoom. */}
        <div
          ref={scroller}
          className="min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain bg-muted"
        >
          {/* The space between pages is in %, so it grows with the zoom too. */}
          <div
            ref={content}
            className="mx-auto w-[calc(min(100%,48rem)*var(--zoom,1))] pb-[env(safe-area-inset-bottom)]"
          >
            {pages.map((url, i) => (
              // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
              <img
                key={url}
                src={url}
                alt={pageCount > 1 ? `Page ${i + 1}` : file.name}
                className="block w-full not-first:mt-[2%]"
              />
            ))}
          </div>
          {ask && (
            <div className="mx-auto mt-6 max-w-sm rounded-xl border border-border bg-surface p-4 text-sm">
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
            <p className="p-6 text-center text-sm text-danger">{error}</p>
          )}
          {loading && (
            <p className="p-6 text-center text-sm text-subtle" role="status">
              Opening…
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Asks for a PDF's password: when attaching it, and when opening its copy later. */
export function PdfPasswordForm({
  wrong,
  onPassword,
}: {
  wrong: boolean;
  onPassword: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (password) onPassword(password);
      }}
    >
      <div className={wrong ? "text-danger" : "text-subtle"}>
        {wrong
          ? "Wrong password, try again."
          : "This PDF has a password (often your birth date or ID digits)."}
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
          aria-label="PDF password"
          placeholder="PDF password"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5"
        />
        <button
          type="submit"
          className="hover-fill rounded-lg bg-accent px-3 text-accent-foreground"
        >
          Open
        </button>
      </div>
      <div className="text-xs text-subtle">
        The password is used on this phone only and never sent or saved.
      </div>
    </form>
  );
}
