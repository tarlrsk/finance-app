import { describe, expect, it } from "vitest";
import {
  formatBaht,
  noCreditText,
  satangFor,
  toBaht,
  toSatang,
} from "@/lib/credit";
import { CreditStore, HISTORY_KEEP, type Kv } from "@/lib/credit-store";

/** An in-memory Redis with Upstash's habit of reading values back as JSON where it can. */
class MemoryKv implements Kv {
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
  it("prices a reply in satang, never 0 when it cost something", () => {
    expect(satangFor(0.068, 36)).toBe(245);
    expect(satangFor(0.00001, 36)).toBe(1);
    expect(satangFor(0, 36)).toBe(0);
    expect(toSatang(4.5)).toBe(450);
    expect(toBaht(-600)).toBe(-6);
  });
  it("writes baht the way the page shows it", () => {
    expect(formatBaht(132)).toBe("฿132");
    expect(formatBaht(4.5)).toBe("฿4.50");
    expect(formatBaht(-6)).toBe("−฿6");
    expect(formatBaht(1500)).toBe("฿1,500");
  });
  it("says credit is used up in the user's language", () => {
    expect(noCreditText(-6, false)).toContain("used up (−฿6 left)");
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
    const rows = await s.list(MONTH, TODAY, [OWNER]);
    expect(rows.map((r) => [r.name, r.plan])).toEqual([
      ["You", "unlimited"],
      ["fah", "unlimited"],
    ]);
    const fah = rows[1];
    await s.remove(fah.id);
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
    expect(
      (await s.list(MONTH, TODAY, [])).find((r) => r.name === "Bank")?.seen,
    ).toBe(false);
    await s.access("bank@example.com", TODAY);
    expect(
      (await s.list(MONTH, TODAY, [])).find((r) => r.name === "Bank")?.seen,
    ).toBe(true);
  });
});

describe("credit", () => {
  it("starts prepaid people with the starting credit and takes each reply's cost off", async () => {
    const s = make();
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const a = await allowed(s, "mint@example.com");
    expect(a.credit).toBe(5000);
    expect(await s.charge(a, 0.068, MONTH)).toBe(4755);
    const st = await s.status(await allowed(s, "mint@example.com"), MONTH);
    expect(st).toEqual({
      admin: false,
      plan: "prepaid",
      left: 47.55,
      used: 2.45,
      low: 20,
    });
  });
  it("counts what unlimited people and owners use, without a balance", async () => {
    const s = make();
    await s.invite("fah@example.com", "Fah", "unlimited", TODAY);
    const fah = await allowed(s, "fah@example.com");
    expect(await s.charge(fah, 0.1, MONTH)).toBeNull();
    const owner = await allowed(s, OWNER);
    await s.charge(owner, 1, MONTH);
    const rows = await s.list(MONTH, TODAY, [OWNER]);
    expect(rows.map((r) => [r.name, r.left, r.used])).toEqual([
      ["You", null, 36],
      ["Fah", null, 3.6],
    ]);
  });
  it("lets the last reply go a little below zero", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    await s.setCredit(id, 400, TODAY);
    const a = await allowed(s, "ploy@example.com");
    expect(await s.charge(a, 0.3, MONTH)).toBe(400 - 1080);
  });
  it("tops up, sets, switches plan and keeps the history newest first", async () => {
    const s = make();
    const { id } = await s.invite(
      "ploy@example.com",
      "Ploy",
      "prepaid",
      "2026-11-28",
    );
    expect((await s.topUp(id, 20000, "2026-12-01")).left).toBe(25000);
    const set = await s.setCredit(id, 15000, "2026-12-21");
    expect([set.was, set.left]).toEqual([25000, 15000]);
    await s.setPlan(id, "unlimited", "2026-12-21");
    expect((await allowed(s, "ploy@example.com")).credit).toBeNull();
    expect(await s.history(id)).toEqual([
      { d: "2026-12-21", k: "plan", p: "unlimited" },
      { d: "2026-12-21", k: "set", a: 15000, was: 25000 },
      { d: "2026-12-01", k: "topup", a: 20000 },
      { d: "2026-11-28", k: "start", a: 5000 },
    ]);
  });
  it("keeps only the last 100 history entries", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    for (let i = 0; i < HISTORY_KEEP + 5; i++) await s.topUp(id, 100, TODAY);
    expect(await s.history(id)).toHaveLength(HISTORY_KEEP);
  });
  it("refuses changes for someone who was removed, and inviting twice", async () => {
    const s = make();
    const { id } = await s.invite("ploy@example.com", "Ploy", "prepaid", TODAY);
    await expect(
      s.invite("PLOY@example.com", "P", "prepaid", TODAY),
    ).rejects.toThrow("already invited");
    await s.remove(id);
    await expect(s.topUp(id, 100, TODAY)).rejects.toThrow("isn't on the list");
    await expect(s.invite(OWNER, "Me", "prepaid", TODAY)).rejects.toThrow(
      "owner",
    );
  });
  it("uses the owner's settings for new people and for pricing", async () => {
    const s = make();
    await s.saveSettings({ rate: 40, start: 0, warn: 1000 });
    await s.invite("mint@example.com", "Mint", "prepaid", TODAY);
    const a = await allowed(s, "mint@example.com");
    expect(a.credit).toBe(0);
    await s.topUp(s.idOf("mint@example.com"), 10000, TODAY);
    expect(
      await s.charge(await allowed(s, "mint@example.com"), 0.1, MONTH),
    ).toBe(9600);
  });
});
