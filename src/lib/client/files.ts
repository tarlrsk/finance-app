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

/** Reads a statement PDF in the browser. Throws PdfPasswordError when a (correct) password is needed. */
export async function readStatement(
  file: File,
  password?: string,
): Promise<Statement> {
  const pdfjs = await loadPdfJs();
  const bytes = await file.arrayBuffer();
  const fileHash = await sha256Hex(bytes);
  const result = await extractPdf(
    pdfjs,
    new Uint8Array(bytes),
    password,
    renderPage,
  );
  return { fileName: file.name.slice(0, 120), fileHash, ...result };
}

type RenderPage = (page: import("pdfjs-dist").PDFPageProxy) => Promise<Image>;

async function renderPage(
  page: import("pdfjs-dist").PDFPageProxy,
): Promise<Image> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, 1400 / base.width) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return { mediaType: "image/jpeg", data: await canvasToBase64(canvas, 0.72) };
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
): Promise<Omit<Statement, "fileName" | "fileHash">> {
  const task = pdfjs.getDocument({ data, password });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    const e = err as { name?: string; code?: number };
    if (e?.name === "PasswordException") {
      throw new PdfPasswordError(
        e.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
      );
    }
    throw new Error("This file couldn't be opened as a PDF.");
  }
  try {
    const pageCount = doc.numPages;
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
