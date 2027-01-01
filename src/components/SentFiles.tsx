"use client";

import { useEffect, useState } from "react";
import { FileViewer } from "@/components/FileViewer";
import type { SentFile } from "@/lib/client/chat-store";
import { loadFile } from "@/lib/client/file-store";

/**
 * The photos and statements of a sent message, from the copies on this phone. Like other chat apps: one photo
 * in its own shape, several as a grid, a PDF as a file card. Tap to open.
 */
export function SentFiles({ files }: { files: SentFile[] }) {
  const [open, setOpen] = useState<{ files: SentFile[]; at: number }>();
  const photos = files.filter((f) => f.kind === "photo");
  const kept = photos.filter((f) => f.id);
  const openPhoto = (f: SentFile) =>
    setOpen({ files: kept, at: kept.indexOf(f) });
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-1.5">
      {photos.length === 1 && (
        <Photo file={photos[0]} alone onOpen={() => openPhoto(photos[0])} />
      )}
      {photos.length > 1 && (
        <div
          className={`grid w-64 max-w-full gap-0.5 overflow-hidden rounded-2xl ${
            photos.length === 2 || photos.length === 4
              ? "grid-cols-2"
              : "grid-cols-3"
          }`}
        >
          {photos.map((f, i) => (
            <Photo key={f.id ?? i} file={f} onOpen={() => openPhoto(f)} />
          ))}
        </div>
      )}
      {files
        .filter((f) => f.kind === "statement")
        .map((f, i) => (
          <StatementCard
            key={f.id ?? i}
            file={f}
            onOpen={() => setOpen({ files: [f], at: 0 })}
          />
        ))}
      {open && (
        <FileViewer
          files={open.files}
          start={open.at}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

/** The small picture of a kept file. "missing": an older message, dropped to save space, or storage blocked. */
function useThumb(file: SentFile): "loading" | "missing" | { url?: string } {
  const { id, kind } = file;
  const [copy, setCopy] = useState<"loading" | "missing" | { url?: string }>(
    id ? "loading" : "missing",
  );
  useEffect(() => {
    if (!id) return;
    let gone = false;
    let url: string | undefined;
    void loadFile(id).then((kept) => {
      if (gone) return;
      if (!kept) return setCopy("missing");
      const picture = kept.thumb ?? (kind === "photo" ? kept.full : undefined);
      url = picture && URL.createObjectURL(picture);
      setCopy({ url });
    });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, kind]);
  return copy;
}

function Photo({
  file,
  alone,
  onOpen,
}: {
  file: SentFile;
  alone?: boolean;
  onOpen: () => void;
}) {
  const copy = useThumb(file);
  const url = typeof copy === "object" ? copy.url : undefined;
  if (copy === "missing")
    return alone ? (
      <div className="max-w-full truncate rounded-2xl bg-muted px-4 py-2.5 text-sm text-subtle">
        Photo no longer on this phone
      </div>
    ) : (
      <div className="flex aspect-[3/4] items-center justify-center bg-muted p-1 text-center text-xs text-subtle">
        Not on this phone
      </div>
    );
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!url}
      aria-label={`Open photo ${file.name}`}
      data-file={file.id} // where the viewer's photo comes from and goes back to (fly.ts)
      data-fly={alone ? "middle" : "top"}
      // The height is fixed from the start, so the chat doesn't jump when the picture arrives.
      className={
        alone
          ? "h-60 max-w-full min-w-28 overflow-hidden rounded-2xl bg-muted"
          : "aspect-[3/4] overflow-hidden bg-muted"
      }
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
        <img
          src={url}
          alt=""
          className={
            alone
              ? "h-full w-auto max-w-full min-w-28 object-cover"
              : "size-full object-cover object-top"
          }
        />
      )}
    </button>
  );
}

function StatementCard({
  file,
  onOpen,
}: {
  file: SentFile;
  onOpen: () => void;
}) {
  const copy = useThumb(file);
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={typeof copy !== "object"}
      aria-label={`Open ${file.name}`}
      data-file={file.id}
      className="flex w-72 max-w-full items-center gap-3 rounded-2xl rounded-br-md bg-muted p-2 pr-4 text-left"
    >
      <PageThumb url={typeof copy === "object" ? copy.url : undefined} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">
          {file.name}
        </span>
        <span className="text-xs text-subtle">
          {copy === "missing" ? "PDF · no longer on this phone" : "PDF"}
        </span>
      </span>
    </button>
  );
}

/** A PDF's first page, small, or a page icon without one. */
export function PageThumb({ url }: { url?: string }) {
  return (
    <span className="flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface text-subtle">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a copy on this phone (blob: URL)
        <img src={url} alt="" className="size-full object-cover object-top" />
      ) : (
        <svg
          viewBox="0 0 24 24"
          className="size-6"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinejoin="round"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />
        </svg>
      )}
    </span>
  );
}
