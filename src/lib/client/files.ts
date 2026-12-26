// Preparing photos and PDF statements on the phone before they are sent.
// Photos are shrunk; a statement PDF is opened here (with its password, which never leaves the phone),
// its text is read page by page, and only that text (or page pictures) is sent.
import type { Attachments } from "@/lib/chat-protocol";
import { MAX_STATEMENT_PAGES, MAX_STATEMENT_TEXT } from "@/lib/chat-protocol";
import {
  linesFromPieces,
  textLooksReadable,
  type TextPiece,
} from "@/lib/client/pdf-text";
import { oneAtATime } from "@/lib/client/one-at-a-time";

type Image = NonNullable<Attachments["images"]>[number];
export type Statement = NonNullable<Attachments["statement"]>;

/** Shrinks a photo to at most `maxSide` pixels as JPEG (Claude reads ~1500 px well; smaller is faster to send). */
export async function shrinkImage(
  file: Blob,
  maxSide = 1568,
  quality = 0.82,
): Promise<Image> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  }).catch(() => {
    throw new Error(
      "This photo format can't be read. Try a screenshot or JPEG.",
    );
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return {
    mediaType: "image/jpeg",
    data: await canvasToBase64(canvas, quality),
  };
}

async function canvasToBase64(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<string> {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) =>
        b ? resolve(b) : reject(new Error("Couldn't prepare the image.")),
      "image/jpeg",
      quality,
    ),
  );
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

/** The picture as a file, e.g. to keep a copy on the phone. */
export function imageToBlob(image: Image): Blob {
  const bytes = Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: image.mediaType });
}

/** Small enough to show many in the chat, sharp enough to recognise a slip. */
export const makeThumb = async (picture: Blob) =>
  imageToBlob(await shrinkImage(picture, 480, 0.75));

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export class PdfPasswordError extends Error {
  constructor(readonly wrong: boolean) {
    super(wrong ? "Wrong password" : "This PDF needs its password");
  }
}

// --- PDF ----------------------------------------------------------------------

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | undefined;

/** Loads PDF.js and its worker only when a PDF is attached (it is large). */
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(
      new URL("./pdf.worker.ts", import.meta.url),
      { type: "module" },
    );
    return pdfjs;
  });
  return pdfjsPromise;
}

// All PDFs share one PDF.js worker, and closing one shuts it for any other still open: one at a time.
const pdfTurn = oneAtATime();

/**
 * Reads a statement PDF in the browser, with a small picture of its first page for the chat (never sent).
 * Throws PdfPasswordError when a (correct) password is needed. Several files wait for each other.
 */
export const readStatement = (file: File, password?: string) =>
  pdfTurn(() => readOne(file, password));

async function readOne(
  file: File,
  password?: string,
): Promise<{ statement: Statement; cover?: Blob }> {
  const pdfjs = await loadPdfJs();
  const bytes = await file.arrayBuffer();
  const fileHash = await sha256Hex(bytes);
  let cover: Blob | undefined;
  const result = await extractPdf(
    pdfjs,
    new Uint8Array(bytes),
    password,
    renderPage,
    async (page) => {
      cover = imageToBlob(await renderPage(page, 480));
    },
  );
  return {
    statement: { fileName: file.name.slice(0, 120), fileHash, ...result },
    cover,
  };
}

/** Pictures of a PDF's pages, one by one, to look at a sent statement again. Stops when `signal` aborts. */
export async function* pdfPages(
  file: Blob,
  password: string | undefined,
  signal: AbortSignal,
): AsyncGenerator<{ picture: Blob; pageCount: number }> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const { task, doc } = await openPdf(pdfjs, data, password);
  try {
    for (let n = 1; n <= doc.numPages && !signal.aborted; n++) {
      const picture = await renderPage(await doc.getPage(n), 1600);
      yield { picture: imageToBlob(picture), pageCount: doc.numPages };
    }
  } finally {
    await task.destroy();
  }
}

type PdfPage = import("pdfjs-dist").PDFPageProxy;
type RenderPage = (page: PdfPage) => Promise<Image>;

async function renderPage(
  page: PdfPage,
  maxWidth = 1400,
): Promise<Image> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({
    scale: Math.min(maxWidth > 1400 ? 3 : 2, maxWidth / base.width),
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return { mediaType: "image/jpeg", data: await canvasToBase64(canvas, 0.72) };
}

async function openPdf(
  pdfjs: Pick<PdfJs, "getDocument" | "PasswordResponses">,
  data: Uint8Array,
  password: string | undefined,
) {
  const task = pdfjs.getDocument({ data, password });
  try {
    return { task, doc: await task.promise };
  } catch (err) {
    await task.destroy().catch(() => {}); // finished before the next PDF is opened
    const e = err as { name?: string; code?: number };
    if (e?.name === "PasswordException") {
      throw new PdfPasswordError(
        e.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
      );
    }
    throw new Error("This file couldn't be opened as a PDF.");
  }
}

/**
 * Opens the PDF (with the password if any) and returns its text, or pictures of the pages when the
 * text can't be read. Separate from the browser parts so it can run in tests (Node).
 */
export async function extractPdf(
  pdfjs: Pick<PdfJs, "getDocument" | "PasswordResponses">,
  data: Uint8Array,
  password: string | undefined,
  render?: RenderPage,
  onFirstPage?: (page: PdfPage) => Promise<void>,
): Promise<Omit<Statement, "fileName" | "fileHash">> {
  const { task, doc } = await openPdf(pdfjs, data, password);
  try {
    const pageCount = doc.numPages;
    // Only for show: the statement is read even when this picture can't be made.
    await onFirstPage?.(await doc.getPage(1)).catch(() => {});
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(pageCount, MAX_STATEMENT_PAGES); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const pieces: TextPiece[] = content.items.flatMap((it) =>
        "str" in it
          ? [
              {
                str: it.str,
                x: it.transform[4],
                y: it.transform[5],
                width: it.width,
                height: it.height,
              },
            ]
          : [],
      );
      pages.push(`--- page ${n} ---\n${linesFromPieces(pieces).join("\n")}`);
    }
    const text = pages.join("\n\n");
    if (textLooksReadable(text) || !render) {
      return { pageCount, text: text.slice(0, MAX_STATEMENT_TEXT) };
    }
    const pageImages: Image[] = [];
    for (let n = 1; n <= Math.min(pageCount, 6); n++)
      pageImages.push(await render(await doc.getPage(n)));
    return { pageCount, text: "", pageImages };
  } finally {
    await task.destroy();
  }
}
