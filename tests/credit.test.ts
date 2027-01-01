import { describe, expect, it } from "vitest";
import {
  formatDollars,
  noCreditText,
  microsFor,
  toDollars,
  toMicros,
} from "@/lib/credit";
import { CreditStore, HISTORY_KEEP, type Kv } from "@/lib/credit-store";

/** An in-memory Redis with Upstash's habit of reading values back as JSON where it can. */
class MemoryKv implements Kv {
  async set(): Promise<unknown> {
    throw new Error("not used here");
  }
  data = new Map<string, unknown>();
  calls = 0;
  down = false;
  private parse(v: unknown) {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  private hit() {
    this.calls++;
    if (this.down) throw new Error("unreachable");
  }
  private hash(key: string) {
    let h = this.data.get(key) as Map<string, string> | undefined;
    if (!h) this.data.set(key, (h = new Map()));
    return h;
  }
  async hgetall(key: string) {
    this.hit();
    const h = this.data.get(key) as Map<string, string> | undefined;
    if (!h || !h.size) return null;
    return Object.fromEntries([...h].map(([k, v]) => [k, this.parse(v)]));
  }
  async hset(key: string, values: Record<string, string | number>) {
    this.hit();
    const h = this.hash(key);
    for (const [k, v] of Object.entries(values)) h.set(k, String(v));
    return 1;
  }
  async hincrby(key: string, field: string, n: number) {
    this.hit();
    const h = this.hash(key);
    const v = Number(h.get(field) ?? 0) + n;
    h.set(field, String(v));
    return v;
  }
  async incrby(key: string, n: number) {
    this.hit();
    const v = Number(this.data.get(key) ?? 0) + n;
    this.data.set(key, String(v));
    return v;
  }
  async expire() {
    this.hit();
    return 1;
  }
  async get(key: string) {
    this.hit();
    return this.data.has(key) ? this.parse(this.data.get(key)) : null;
  }
  async sadd(key: string, m: string) {
    this.hit();
    const s = (this.data.get(key) as Set<string>) ?? new Set();
    s.add(m);
    this.data.set(key, s);
    return 1;
  }
  async srem(key: string, m: string) {
    this.hit();
    (this.data.get(key) as Set<string> | undefined)?.delete(m);
    return 1;
  }
  async smembers(key: string) {
    this.hit();
    return [...((this.data.get(key) as Set<string>) ?? [])].map(
      (m) => this.parse(m) as string,
    );
  }
  async del(...keys: string[]) {
    this.hit();
    keys.forEach((k) => this.data.delete(k));
    return keys.length;
  }
  async lpush(key: string, ...values: string[]) {
    this.hit();
    const l = (this.data.get(key) as string[]) ?? [];
    l.unshift(...values.reverse());
    this.data.set(key, l);
    return l.length;
  }
  async ltrim(key: string, start: number, stop: number) {
    this.hit();
    const l = (this.data.get(key) as string[]) ?? [];
    this.data.set(key, l.slice(start, stop + 1));
    return "OK";
  }
  async lrange(key: string, start: number, stop: number) {
    this.hit();
    const l = (this.data.get(key) as string[]) ?? [];
    return l
      .slice(start, stop === -1 ? undefined : stop + 1)
      .map((v) => this.parse(v));
  }
  async llen(key: string) {
    this.hit();
    return ((this.data.get(key) as string[]) ?? []).length;
  }
  async ping() {
    this.hit();
    return "PONG";
  }
}

const OWNER = "owner@example.com";
const TODAY = "2026-12-21";
const MONTH = "2026-12";
const make = (kv: Kv | null = new MemoryKv(), legacy: string[] = []) =>
  new CreditStore({
    kv,
    secret: "test-secret",
    admins: [OWNER],
    legacyAllowed: legacy,
  });

async function allowed(store: CreditStore, email: string) {
  const a = await store.access(email, TODAY);
  if (!a.allowed) throw new Error(`not allowed: ${a.reason}`);
  return a;
}

describe("money helpers", () => {
  it("counts a reply in micro-dollars, never 0 when it cost something", () => {
    expect(microsFor(0.068)).toBe(68_000);
    expect(microsFor(0.0000001)).toBe(1);
    expect(microsFor(0)).toBe(0);
    expect(toMicros(4.5)).toBe(4_500_000);
    expect(toDollars(-180_000)).toBe(-0.18);
  });
  it("writes dollars the way the page shows them", () => {
    expect(formatDollars(5)).toBe("$5");
    expect(formatDollars(3.42)).toBe("$3.42");
    expect(formatDollars(3.5)).toBe("$3.50");
    expect(formatDollars(-0.18)).toBe("−$0.18");
    expect(formatDollars(0.004)).toBe("$0.004");
    expect(formatDollars(1500)).toBe("$1,500");
    expect(formatDollars(0)).toBe("$0");
  });
  it("says credit is used up in the user's language", () => {
    expect(noCreditText(-0.18, false)).toContain("used up (−$0.18 left)");
    expect(noCreditText(0, true)).toContain("เครดิต AI หมดแล้ว");
  });
});

describe("ids and locking", () => {
  it("gives one id per email, whatever the case, starting with a letter", () => {
    const s = make();
    expect(s.idOf("Mint@Example.com ")).toBe(s.idOf("mint@example.com"));
    expect(s.idOf("mint@example.com")).toMatch(/^p[0-9a-f]{23}$/);
    expect(s.idOf("mint@example.com")).not.toBe(s.idOf("ploy@example.com"));
  });
  it("stores names and emails locked, never readable", async () => {
    const kv = new MemoryKv();
    const s = make(kv);
    const { id } = await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const raw = JSON.stringify([
      ...(kv.data.get(`fc:person:${id}`) as Map<string, string>),
    ]);
    expect(raw).not.toContain("mint@example.com");
    expect(raw).not.toContain("Mint");
    expect(s.unlock(s.lock("ploy@example.com"))).toBe("ploy@example.com");
    expect(make().unlock("v1.garbage")).toBe("");
  });
});

describe("access", () => {
  it("lets owners in without asking the store, and never limits them", async () => {
    const kv = new MemoryKv();
    kv.down = true;
    const a = await allowed(make(kv), OWNER);
    expect(a).toMatchObject({ admin: true, plan: "unlimited", credit: null });
  });
  it("refuses people who aren't invited, and anyone when the store is down", async () => {
    const kv = new MemoryKv();
    const s = make(kv);
    expect(await s.access("stranger@example.com", TODAY)).toEqual({
      allowed: false,
      reason: "not-invited",
    });
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    kv.down = true;
    expect(await s.access("mint@example.com", TODAY)).toEqual({
      allowed: false,
      reason: "unavailable",
    });
  });
  it("keeps the old allow list working until the owner opens the page, then the store decides", async () => {
    const kv = new MemoryKv();
    const s = make(kv, ["fah@example.com", OWNER]);
    expect((await allowed(s, "fah@example.com")).plan).toBe("unlimited");
    const rows = await s.list(MONTH, TODAY, [OWNER], OWNER);
    expect(rows.map((r) => [r.name, r.plan])).toEqual([
      ["You", "unlimited"],
      ["fah", "unlimited"],
    ]);
    await s.remove(rows[1].id);
    expect((await s.access("fah@example.com", TODAY)).allowed).toBe(false);
  });
  it("without Upstash (local development) uses the old allow list and limits nobody", async () => {
    const s = make(null, ["fah@example.com"]);
    expect((await allowed(s, "fah@example.com")).credit).toBeNull();
    expect((await s.access("x@example.com", TODAY)).allowed).toBe(false);
  });
  it("marks when an invited person first opens the app", async () => {
    const s = make();
    await s.invite("bank@example.com", "Bank", "prepaid", TODAY);
    const bank = async () =>
      (await s.list(MONTH, TODAY, [])).find((r) => r.name === "Bank");
    expect((await bank())?.seen).toBe(false);
    await s.access("bank@example.com", TODAY);
    expect((await bank())?.seen).toBe(true);
  });
});

describe("owners on the page", () => {
  it("shows the owner looking as You first, and other owners by their email", async () => {
    const s = make();
    const rows = await s.list(
      MONTH,
      TODAY,
      ["second@example.com", OWNER],
      OWNER,
    );
    expect(rows.map((r) => [r.name, r.admin])).toEqual([
      ["You", true],
      ["second", true],
    ]);
  });
});

describe("the record in one owner's sheet", () => {
  it("makes the first owner who asks the keeper, until another takes it over", async () => {
    const s = make();
    expect(await s.keeper(OWNER)).toBe(s.idOf(OWNER));
    expect(await s.keeper("second@example.com")).toBe(s.idOf(OWNER));
    await s.setKeeper("second@example.com");
    expect(await s.keeper(OWNER)).toBe(s.idOf("second@example.com"));
  });
  it("keeps waiting records locked, oldest first, and drops only those written", async () => {
    const kv = new MemoryKv();
    const s = make(kv);
    await s.queueRecord({ what: "Top-up", email: "mint@example.com" });
    await s.queueRecord({ what: "Added", email: "ploy@example.com" });
    expect(JSON.stringify([...kv.data.values()])).not.toContain("mint@");
    const { rows, count } = await s.pendingRecords<{ what: string }>();
    expect(rows.map((r) => r.what)).toEqual(["Top-up", "Added"]);
    await s.queueRecord({ what: "Set credit" }); // arrives while the sheet is being written
    await s.dropRecords(count);
    expect((await s.pendingRecords<{ what: string }>()).rows).toEqual([
      { what: "Set credit" },
    ]);
    expect(await s.waitingRecords()).toBe(1);
  });
  it("is due a snapshot once a day", async () => {
    const s = make();
    expect(await s.snapshotDue(TODAY)).toBe(true);
    await s.markSnapshot(TODAY);
    expect(await s.snapshotDue(TODAY)).toBe(false);
    expect(await s.snapshotDue("2026-12-22")).toBe(true);
  });
});

describe("credit", () => {
  it("starts prepaid people with the starting credit and takes each reply's exact cost off", async () => {
    const s = make();
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const a = await allowed(s, "mint@example.com");
    expect(a.credit).toBe(1_500_000);
    expect(await s.charge(a, 0.068, MONTH, "simple")).toBe(1_432_000);
    const st = await s.status(await allowed(s, "mint@example.com"), MONTH);
    expect(st).toEqual({
      admin: false,
      plan: "prepaid",
      left: 1.432,
      used: 0.068,
      low: 0.5,
    });
  });
  it("counts what unlimited people and owners use, without a balance", async () => {
    const s = make();
    await s.invite("fah@example.com", "Fah", "unlimited", TODAY);
    const fah = await allowed(s, "fah@example.com");
    expect(await s.charge(fah, 0.1, MONTH, "simple")).toBeNull();
    await s.charge(await allowed(s, OWNER), 1, MONTH, "simple");
    const rows = await s.list(MONTH, TODAY, [OWNER], OWNER);
    expect(rows.map((r) => [r.name, r.left, r.used, r.total])).toEqual([
      ["You", null, 1, 1],
      ["Fah", null, 0.1, 0.1],
    ]);
    // A new month starts "this month" at 0; the total keeps going.
    await s.charge(fah, 0.2, "2027-01", "simple");
    const jan = await s.list("2027-01", TODAY, [OWNER], OWNER);
    expect(jan.find((r) => r.name === "Fah")).toMatchObject({
      used: 0.2,
      total: 0.3,
    });
  });
  it("lets the last reply go a little below zero", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    await s.setCredit(id, 100_000, TODAY);
    const a = await allowed(s, "ploy@example.com");
    expect(await s.charge(a, 0.3, MONTH, "simple")).toBe(-200_000);
  });
  it("tops up, sets, switches plan and keeps the history newest first", async () => {
    const s = make();
    const { id } = await s.invite(
      "ploy@example.com",
      "Ploy",
      "prepaid",
      "2026-11-28",
    );
    expect((await s.topUp(id, 5_000_000, "2026-12-01")).left).toBe(6_500_000);
    const set = await s.setCredit(id, 4_000_000, "2026-12-21");
    expect([set.was, set.left]).toEqual([6_500_000, 4_000_000]);
    await s.setPlan(id, "unlimited", "2026-12-21");
    expect((await allowed(s, "ploy@example.com")).credit).toBeNull();
    expect(await s.history(id)).toEqual([
      { d: "2026-12-21", k: "plan", p: "unlimited" },
      { d: "2026-12-21", k: "set", a: 4_000_000, was: 6_500_000 },
      { d: "2026-12-01", k: "topup", a: 5_000_000 },
      { d: "2026-11-28", k: "start", a: 1_500_000 },
    ]);
  });
  it("keeps only the last 100 history entries", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    for (let i = 0; i < HISTORY_KEEP + 5; i++) await s.topUp(id, 100, TODAY);
    expect(await s.history(id)).toHaveLength(HISTORY_KEEP);
  });
  it("sends the last 20 history entries with the page, so a sheet opens complete", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    for (let i = 0; i < 30; i++) await s.topUp(id, 100, TODAY);
    const rows = await s.list(MONTH, TODAY, [OWNER], OWNER);
    expect(rows.find((r) => r.id === id)?.history).toHaveLength(20);
  });
  it("refuses changes for someone who was removed, and inviting twice", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    await expect(
      s.invite("PLOY@example.com", "P", "prepaid", TODAY),
    ).rejects.toThrow("already on the list");
    await s.remove(id);
    await expect(s.topUp(id, 100, TODAY)).rejects.toThrow("isn't on the list");
    await expect(s.invite(OWNER, "Me", "prepaid", TODAY)).rejects.toThrow(
      "owner",
    );
  });
  it("uses the owner's settings for new people", async () => {
    const s = make();
    await s.saveSettings({ start: 0, warn: 250_000 });
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const a = await allowed(s, "mint@example.com");
    expect(a.credit).toBe(0);
    expect((await s.status(a, MONTH)).low).toBe(0.25);
  });
});

describe("what the AI cost was for", () => {
  it("adds everyone's replies up by kind and month, most expensive first", async () => {
    const s = make();
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const mint = await allowed(s, "mint@example.com");
    const owner = await allowed(s, OWNER);
    await s.charge(mint, 0.001, MONTH, "simple");
    await s.charge(owner, 0.002, MONTH, "simple");
    await s.charge(owner, 0.3, MONTH, "statement");
    await s.charge(owner, 0.08, "2027-01", "photo");
    expect(await s.costs(MONTH)).toEqual([
      { kind: "statement", replies: 1, usd: 0.3 },
      { kind: "simple", replies: 2, usd: 0.003 },
    ]);
    expect(await s.costs("2027-01")).toEqual([
      { kind: "photo", replies: 1, usd: 0.08 },
    ]);
    expect(await s.costs("2026-11")).toEqual([]);
  });
  it("still takes the credit off when counting the kind fails", async () => {
    const kv = new MemoryKv();
    const s = make(kv);
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const mint = await allowed(s, "mint@example.com");
    const real = kv.hincrby.bind(kv);
    kv.hincrby = async (key, field, n) => {
      if (key.includes("kinds")) throw new Error("unreachable");
      return real(key, field, n);
    };
    expect(await s.charge(mint, 0.5, MONTH, "photo")).toBe(1_000_000);
  });
});
