import { beforeEach, describe, expect, it } from "vitest";
import { loadDraft, saveDraft } from "@/lib/client/chat-store";

describe("draft message", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage;
  });

  it("keeps what was typed until it is sent", () => {
    expect(loadDraft("a@example.com")).toBe("");
    saveDraft("a@example.com", "ข้าว 60");
    expect(loadDraft("A@example.com")).toBe("ข้าว 60");
    saveDraft("a@example.com", ""); // sent: the box is empty again
    expect(loadDraft("a@example.com")).toBe("");
  });

  it("is kept per person", () => {
    saveDraft("a@example.com", "one");
    expect(loadDraft("b@example.com")).toBe("");
  });
});
