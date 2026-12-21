import { beforeEach, describe, expect, it } from "vitest";
import {
  loadDraft,
  saveDraft,
  withOtherTabs,
  type ChatMessage,
} from "@/lib/client/chat-store";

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

describe("chat shared by several tabs", () => {
  const msg = (id: string, at: number): ChatMessage => ({
    id,
    role: "user",
    content: id,
    createdAt: at,
  });

  it("adds what another tab saved, in time order", () => {
    const mine = [msg("a", 1), msg("c", 3)];
    const stored = [msg("a", 1), msg("b", 2)];
    const out = withOtherTabs(mine, stored, new Set(["a", "c"]));
    expect(out.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("does not bring back what this tab removed", () => {
    const out = withOtherTabs(
      [msg("a", 1)],
      [msg("a", 1), msg("x", 2)],
      new Set(["a", "x"]),
    );
    expect(out.map((m) => m.id)).toEqual(["a"]);
  });
});
