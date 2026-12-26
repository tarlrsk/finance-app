import { describe, expect, it } from "vitest";
import {
  contentForHistory,
  usedFileIds,
  type ChatMessage,
} from "@/lib/client/chat-store";
import { filesToDrop, type KeptInfo } from "@/lib/client/file-store";

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const kept = (id: string, hoursAgo: number, size = 1): KeptInfo => ({
  id,
  email: "a@example.com",
  at: NOW - hoursAgo * HOUR,
  size,
});

describe("copies of sent files", () => {
  it("keeps what the chat shows, and drops copies whose message is gone after a day", () => {
    const files = [kept("shown", 500), kept("gone", 30), kept("saving", 1)];
    expect(filesToDrop(files, new Set(["shown"]), NOW)).toEqual(["gone"]);
  });

  it("drops the oldest over the number limit, whatever order they come in", () => {
    const files = [kept("old", 3), kept("new", 1), kept("mid", 2)];
    const used = new Set(["old", "new", "mid"]);
    expect(filesToDrop(files, used, NOW, 2)).toEqual(["old"]);
  });

  it("over the size limit, drops the one that doesn't fit and everything older", () => {
    const files = [kept("new", 1, 5), kept("big", 2, 50), kept("old", 3, 1)];
    const used = new Set(["new", "big", "old"]);
    expect(filesToDrop(files, used, NOW, 10, 20)).toEqual(["big", "old"]);
  });

  it("finds the copies in the chat; older messages have none", () => {
    const msg = (files?: ChatMessage["files"]): ChatMessage => ({
      id: "m",
      role: "user",
      content: "Record this photo",
      createdAt: 1,
      files,
    });
    const messages = [
      msg(),
      msg([{ kind: "photo", name: "old.jpg" }]),
      msg([{ kind: "photo", name: "slip.jpg", id: "f1" }]),
    ];
    expect([...usedFileIds(messages)]).toEqual(["f1"]);
    // The AI is told the name only, as before.
    expect(contentForHistory(messages[2])).toBe(
      "[photo sent: slip.jpg]\nRecord this photo",
    );
  });
});
