import { describe, expect, it } from "vitest";
import {
  MAX_BODY_BYTES,
  MAX_IMAGES,
  chatRequestSchema,
  historyToSend,
} from "@/lib/chat-protocol";
import type { SentFile } from "@/lib/client/chat-store";
import { oneAtATime } from "@/lib/client/one-at-a-time";
import { notSentText, picturesFit, stepsFor } from "@/lib/client/send-steps";

const image = (size = 10) => ({
  mediaType: "image/jpeg" as const,
  data: "a".repeat(size),
});
const photo = (n: number): SentFile => ({
  kind: "photo",
  name: `slip${n}.jpg`,
  id: `p${n}`,
});
/** A statement of `rows` lines; more than 120 are sent in parts. */
const statement = (name: string, hash: string, rows = 5) => ({
  statement: {
    fileName: name,
    fileHash: hash.repeat(64),
    pageCount: 1,
    text: Array.from({ length: rows }, (_, i) => `01/11/26 SHOP ${i} 10.00`).join(
      "\n",
    ),
  },
  file: { kind: "statement" as const, name, id: name },
});
const none = { images: [], photos: [], statements: [] };

describe("what one tap on Send becomes", () => {
  it("sends photos in one request, up to the limit the server takes", () => {
    const images = Array.from({ length: MAX_IMAGES }, () => image());
    const steps = stepsFor("", { ...none, images, photos: [photo(1)] });
    expect(steps).toEqual([
      { text: "", attachments: { images }, files: [photo(1)] },
    ]);
    const request = (list: typeof images) =>
      chatRequestSchema.safeParse({
        messages: [{ role: "user", content: "Record these photos" }],
        attachments: { images: list },
      }).success;
    expect(request(images)).toBe(true);
    expect(request([...images, image()])).toBe(false);
  });

  it("sends one short statement as before", () => {
    const a = statement("a.pdf", "a");
    expect(stepsFor("", { ...none, statements: [a] })).toEqual([
      {
        text: "Import this statement",
        attachments: { statement: a.statement },
        files: [a.file],
      },
    ]);
  });

  it("sends each statement on its own, the note and photos with the first only", () => {
    const steps = stepsFor("lunch 60 too", {
      images: [image()],
      photos: [photo(1)],
      statements: [statement("a.pdf", "a"), statement("b.pdf", "b")],
    });
    expect(steps.map((s) => s.text)).toEqual([
      "lunch 60 too",
      "Import this statement (2 of 2)",
    ]);
    expect(steps.map((s) => s.attachments.images?.length ?? 0)).toEqual([1, 0]);
    expect(steps.map((s) => s.attachments.statement?.fileName)).toEqual([
      "a.pdf",
      "b.pdf",
    ]);
    expect(steps.map((s) => s.files.map((f) => f.name))).toEqual([
      ["slip1.jpg", "a.pdf"],
      ["b.pdf"],
    ]);
  });

  it("keeps a long statement's parts together, and folds them away in the history", () => {
    const steps = stepsFor("", {
      ...none,
      statements: [statement("a.pdf", "a"), statement("b.pdf", "b", 200)],
    });
    expect(steps.map((s) => s.text)).toEqual([
      "Import this statement (1 of 2)",
      "Import this statement (2 of 2, 2 parts)",
      "Statement part 2 of 2",
    ]);
    expect(steps.map((s) => s.part?.index)).toEqual([undefined, 1, 2]);
    expect(steps[2].files[0].name).toBe("b.pdf (part 2 of 2)");
    const history = steps.flatMap((s, i) => [
      { role: "user" as const, content: s.text, laterPart: (s.part?.index ?? 0) > 1 },
      { role: "assistant" as const, content: `reply ${i + 1}` },
    ]);
    expect(
      historyToSend([...history, { role: "user", content: "yes" }]).map(
        (m) => m.content,
      ),
    ).toEqual([
      "Import this statement (1 of 2)",
      "reply 1",
      "Import this statement (2 of 2, 2 parts)",
      "reply 2\n\nreply 3",
      "yes",
    ]);
  });

  it("names the other statements still waiting after a stop, not the stopped one's own parts", () => {
    const steps = stepsFor("", {
      ...none,
      statements: [
        statement("a.pdf", "a", 200),
        statement("b.pdf", "b", 200),
        statement("c.pdf", "c"),
      ],
    });
    expect(steps).toHaveLength(5);
    expect(notSentText(steps, 0)).toBe("Not sent yet: b.pdf, c.pdf.");
    expect(notSentText(steps, 3)).toBe("Not sent yet: c.pdf.");
    expect(notSentText(steps, 4)).toBe("");
  });

  it("checks the size of the photos plus the first statement's page pictures", () => {
    const big = image(MAX_BODY_BYTES / 4);
    const scanned = (n: number) => ({
      ...statement("s.pdf", "a").statement,
      text: "",
      pageImages: Array.from({ length: n }, () => big),
    });
    expect(picturesFit([big, big, big], [])).toBe(true);
    expect(picturesFit([big, big, big, big], [])).toBe(false);
    expect(picturesFit([big, big], [scanned(2)])).toBe(false);
    // Each statement is its own request, so the second one's pictures don't count here.
    expect(picturesFit([big], [scanned(1), scanned(3)])).toBe(true);
  });
});

describe("PDFs opened one at a time", () => {
  it("waits for the one before, also when that one fails", async () => {
    const turn = oneAtATime();
    const log: string[] = [];
    const job = (name: string, fail = false) =>
      turn(async () => {
        log.push(`${name} starts`);
        await new Promise((r) => setTimeout(r, 1));
        log.push(`${name} ends`);
        if (fail) throw new Error("locked");
        return name;
      });
    const done = await Promise.allSettled([job("a", true), job("b"), job("c")]);
    expect(done.map((d) => d.status)).toEqual([
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
    expect(log).toEqual([
      "a starts",
      "a ends",
      "b starts",
      "b ends",
      "c starts",
      "c ends",
    ]);
  });
});
