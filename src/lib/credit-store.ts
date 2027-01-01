// Who may use the app and how much AI credit they have, kept in a small key-value store (Upstash Redis).
// Only the server uses this. Nothing here is money data from anyone's sheet: it is invites, a credit
// number per person, and a short top-up history.
//
// Emails are never stored readable: a person is known by an id made from their email with the app's
// secret (HMAC), and their name and email are stored locked (AES-GCM) so the owner's page can show them.
//
// Money is in micro-dollars (millionths of a US dollar), whole numbers.
//
//   fc:settings              hash  start_micros · warn_micros · ready
//   fc:people                set   ids of everyone invited ("p" + 23 hex characters)
//   fc:person:<id>           hash  plan · micros (credit left) · name (locked) · email (locked) · since · seen
//   fc:spent:<id>:<YYYY-MM>  int   micro-dollars of AI used that month (deletes itself after ~13 months)
//   fc:kinds:<YYYY-MM>       hash  <kind>_n (replies) · <kind>_micros, everyone together (also ~13 months)
//   fc:total:<id>            int   micro-dollars of AI used in total (since counting began)
//   fc:log:<id>              list  last 100 changes, newest first (the owner's sheet keeps them all)
//   fc:record                hash  keeper (the owner whose sheet keeps the record) · snap (last snapshot day)
//   fc:reply:<id>:<reply>    a finished reply the phone may have missed, locked, 15 minutes (reply-copy.ts)
//   fc:pending               list  records waiting for the keeper's sheet (locked), newest first
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import {
  COST_KINDS,
  DEFAULT_SETTINGS,
  normalEmail,
  microsFor,
  toDollars,
  type CostKind,
  type CostRow,
  type CreditSettings,
  type CreditStatus,
  type HistoryEntry,
  type PersonRow,
  type Plan,
} from "@/lib/credit";

/** The few Redis commands used (the Upstash client has them; tests use an in-memory one). */
export interface Kv {
  hgetall(key: string): Promise<Record<string, unknown> | null>;
  hset(key: string, values: Record<string, string | number>): Promise<unknown>;
  hincrby(key: string, field: string, increment: number): Promise<number>;
  incrby(key: string, increment: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  get(key: string): Promise<unknown>;
  set(key: string, value: string, opts: { ex: number }): Promise<unknown>; // ex: seconds it lives
  sadd(key: string, member: string): Promise<unknown>;
  srem(key: string, member: string): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
  del(...keys: string[]): Promise<unknown>;
  lpush(key: string, ...values: string[]): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<unknown[]>;
  llen(key: string): Promise<number>;
  ping(): Promise<unknown>;
}

export const HISTORY_KEEP = 100;
/** History entries sent with the page, so a person's sheet opens complete (no loading, no jump). */
export const PAGE_HISTORY = 20;
const USED_TTL = 400 * 24 * 60 * 60; // a month's "used" counter lives ~13 months

export type Access =
  | { allowed: false; reason: "not-invited" | "unavailable" }
  | {
      allowed: true;
      admin: boolean;
      id: string | null; // null: no store (local development)
      plan: Plan;
      credit: number | null; // micro-dollars left; null = unlimited
      settings: CreditSettings;
    };

export class CreditError extends Error {}

type Options = {
  kv: Kv | null; // null: not set up (then the old ALLOWED_EMAILS list decides, nobody is limited)
  secret: string;
  admins: string[];
  legacyAllowed?: string[]; // ALLOWED_EMAILS: used until the owner first opens the People page
  prefix?: string;
};

export class CreditStore {
  readonly kv: Kv | null;
  private secret: string;
  private admins: Set<string>;
  private legacy: Set<string>;
  private p: string;

  constructor(o: Options) {
    this.kv = o.kv;
    this.secret = o.secret;
    this.admins = new Set(o.admins.map(normalEmail).filter(Boolean));
    this.legacy = new Set(
      (o.legacyAllowed ?? []).map(normalEmail).filter(Boolean),
    );
    this.p = o.prefix ?? "fc:";
  }

  // ---- ids and locking -------------------------------------------------------------------------------

  /**
   * The same email always gives the same id; without the secret nobody can tell whose it is. It starts
   * with a letter so Upstash never reads it back as a number.
   */
  idOf(email: string): string {
    const hash = createHmac("sha256", this.secret)
      .update(`person:${normalEmail(email)}`)
      .digest("hex");
    return `p${hash.slice(0, 23)}`;
  }

  private key(): Buffer {
    return createHash("sha256").update(`credit-lock:${this.secret}`).digest();
  }

  lock(text: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key(), iv);
    const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url")}`;
  }

  unlock(locked: unknown): string {
    if (typeof locked !== "string" || !locked.startsWith("v1.")) return "";
    try {
      const raw = Buffer.from(locked.slice(3), "base64url");
      const d = createDecipheriv(
        "aes-256-gcm",
        this.key(),
        raw.subarray(0, 12),
      );
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString(
        "utf8",
      );
    } catch {
      return "";
    }
  }

  isAdmin(email: string): boolean {
    return this.admins.has(normalEmail(email));
  }

  // ---- keys ------------------------------------------------------------------------------------------

  private k = {
    settings: () => `${this.p}settings`,
    people: () => `${this.p}people`,
    person: (id: string) => `${this.p}person:${id}`,
    used: (id: string, month: string) => `${this.p}spent:${id}:${month}`,
    kinds: (month: string) => `${this.p}kinds:${month}`,
    total: (id: string) => `${this.p}total:${id}`,
    record: () => `${this.p}record`,
    pending: () => `${this.p}pending`,
    history: (id: string) => `${this.p}log:${id}`,
  };

  private need(): Kv {
    if (!this.kv) throw new CreditError("Upstash isn't set up for this app.");
    return this.kv;
  }

  // ---- settings --------------------------------------------------------------------------------------

  async settings(): Promise<CreditSettings & { ready: boolean }> {
    const s = this.kv ? await this.kv.hgetall(this.k.settings()) : null;
    const num = (v: unknown, d: number) => {
      const n = Number(v);
      return v !== undefined && v !== null && v !== "" && Number.isFinite(n)
        ? n
        : d;
    };
    return {
      start: num(s?.start_micros, DEFAULT_SETTINGS.start),
      warn: num(s?.warn_micros, DEFAULT_SETTINGS.warn),
      ready: s?.ready === "1" || s?.ready === 1,
    };
  }

  async saveSettings(s: CreditSettings): Promise<void> {
    if (!(s.start >= 0) || !(s.warn >= 0))
      throw new CreditError("Amounts can't be negative.");
    await this.need().hset(this.k.settings(), {
      start_micros: Math.round(s.start),
      warn_micros: Math.round(s.warn),
      ready: "1",
    });
  }

  // ---- access (every request) ------------------------------------------------------------------------

  /**
   * May this person use the app, and with how much credit? Owners (ADMIN_EMAILS) are always allowed and
   * never limited, even when the store can't be reached. Anyone else is refused when it can't be checked.
   */
  async access(email: string, today: string): Promise<Access> {
    const admin = this.isAdmin(email);
    const id = this.idOf(email);
    if (!this.kv) {
      return admin || this.legacy.has(normalEmail(email))
        ? {
            allowed: true,
            admin,
            id: null,
            plan: "unlimited",
            credit: null,
            settings: DEFAULT_SETTINGS,
          }
        : { allowed: false, reason: "not-invited" };
    }
    try {
      const [settings, person] = await Promise.all([
        this.settings(),
        admin ? Promise.resolve(null) : this.kv.hgetall(this.k.person(id)),
      ]);
      if (admin)
        return {
          allowed: true,
          admin,
          id,
          plan: "unlimited",
          credit: null,
          settings,
        };
      if (
        person &&
        (person.plan === "prepaid" || person.plan === "unlimited")
      ) {
        if (!person.seen)
          await this.kv.hset(this.k.person(id), { seen: today });
        const plan = person.plan as Plan;
        return {
          allowed: true,
          admin,
          id,
          plan,
          credit: plan === "prepaid" ? Number(person.micros ?? 0) || 0 : null,
          settings,
        };
      }
      // Before the owner first opens the People page, the old allow list still decides.
      if (!settings.ready && this.legacy.has(normalEmail(email)))
        return {
          allowed: true,
          admin,
          id,
          plan: "unlimited",
          credit: null,
          settings,
        };
      return { allowed: false, reason: "not-invited" };
    } catch (err) {
      console.error(
        "credit store unreachable:",
        err instanceof Error ? err.message : err,
      );
      if (admin)
        return {
          allowed: true,
          admin,
          id: null,
          plan: "unlimited",
          credit: null,
          settings: DEFAULT_SETTINGS,
        };
      return { allowed: false, reason: "unavailable" };
    }
  }

  /** What the person sees about their own credit. */
  async status(
    access: Extract<Access, { allowed: true }>,
    month: string,
  ): Promise<CreditStatus> {
    let used = 0;
    if (this.kv && access.id) {
      try {
        used = Number(await this.kv.get(this.k.used(access.id, month))) || 0;
      } catch {
        // the number is only for show
      }
    }
    return {
      admin: access.admin,
      plan: access.plan,
      left: access.credit === null ? null : toDollars(access.credit),
      used: toDollars(used),
      low: toDollars(access.settings.warn),
    };
  }

  /**
   * Takes one reply's cost off a prepaid person's credit and adds it to this month's use (everyone,
   * owners included, so the page shows what each person costs), and to what this kind of reply cost.
   * Returns the micro-dollars left, or null.
   */
  async charge(
    access: Extract<Access, { allowed: true }>,
    usd: number,
    month: string,
    kind: CostKind,
  ): Promise<number | null> {
    if (!this.kv || !access.id) return null;
    const micros = microsFor(usd);
    if (!micros) return access.credit;
    const used = this.k.used(access.id, month);
    const [left] = await Promise.all([
      access.plan === "prepaid"
        ? this.kv.hincrby(this.k.person(access.id), "micros", -micros)
        : Promise.resolve(null),
      this.kv.incrby(used, micros).then(() => this.kv!.expire(used, USED_TTL)),
      this.kv.incrby(this.k.total(access.id), micros),
      this.countKind(kind, micros, month),
    ]);
    return left;
  }

  /** Only for the owner's overview, so a failure here never gets in the way of the credit itself. */
  private async countKind(kind: CostKind, micros: number, month: string) {
    const key = this.k.kinds(month);
    try {
      await Promise.all([
        this.kv!.hincrby(key, `${kind}_n`, 1),
        this.kv!.hincrby(key, `${kind}_micros`, micros),
      ]);
      await this.kv!.expire(key, USED_TTL);
    } catch (err) {
      console.error(
        "cost by kind failed:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  /** What a month's AI cost was for, everyone together, most expensive first. */
  async costs(month: string): Promise<CostRow[]> {
    const h = (await this.need().hgetall(this.k.kinds(month))) ?? {};
    return COST_KINDS.map((kind) => ({
      kind,
      replies: Number(h[`${kind}_n`]) || 0,
      usd: toDollars(Number(h[`${kind}_micros`]) || 0),
    }))
      .filter((r) => r.replies > 0)
      .sort((a, b) => b.usd - a.usd);
  }

  // ---- the owner's page -----------------------------------------------------------------------------

  /** Everyone: owners first, then invited people by name. Also takes in the old allow list once. */
  async list(
    month: string,
    today: string,
    ownerEmails: string[],
    me = "", // the owner looking at the page: shown as "You", other owners by their email
  ): Promise<PersonRow[]> {
    const kv = this.need();
    await this.adoptLegacy(today);
    const ids = (await kv.smembers(this.k.people())).map(String);
    const rows = await Promise.all(
      ids.map(async (id): Promise<PersonRow | null> => {
        const [p, used, total, history] = await Promise.all([
          kv.hgetall(this.k.person(id)),
          kv.get(this.k.used(id, month)),
          kv.get(this.k.total(id)),
          this.history(id, PAGE_HISTORY),
        ]);
        if (!p || (p.plan !== "prepaid" && p.plan !== "unlimited")) return null;
        const plan = p.plan as Plan;
        return {
          id,
          name: this.unlock(p.name) || "(no name)",
          email: this.unlock(p.email),
          admin: false,
          plan,
          left:
            plan === "prepaid" ? toDollars(Number(p.micros ?? 0) || 0) : null,
          balance: toDollars(Number(p.micros ?? 0) || 0),
          used: toDollars(Number(used) || 0),
          total: toDollars(Number(total) || 0),
          history,
          since: typeof p.since === "string" ? p.since : undefined,
          seen: Boolean(p.seen),
        };
      }),
    );
    const owners = await Promise.all(
      ownerEmails.map(async (email): Promise<PersonRow> => {
        const id = this.idOf(email);
        const [used, total] = await Promise.all([
          kv.get(this.k.used(id, month)),
          kv.get(this.k.total(id)),
        ]);
        return {
          id,
          name:
            normalEmail(email) === normalEmail(me)
              ? "You"
              : email.split("@")[0],
          email,
          admin: true,
          plan: "unlimited",
          left: null,
          balance: 0,
          used: toDollars(Number(used) || 0),
          total: toDollars(Number(total) || 0),
          seen: true,
        };
      }),
    );
    owners.sort((a, b) => Number(b.name === "You") - Number(a.name === "You"));
    const people = rows
      .filter((r): r is PersonRow => r !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...owners, ...people];
  }

  async history(id: string, count = HISTORY_KEEP): Promise<HistoryEntry[]> {
    const raw = await this.need().lrange(this.k.history(id), 0, count - 1);
    return raw.flatMap((r) => {
      try {
        const e = (typeof r === "string" ? JSON.parse(r) : r) as HistoryEntry;
        return e && typeof e.d === "string" ? [e] : [];
      } catch {
        return [];
      }
    });
  }

  private async record(id: string, e: HistoryEntry) {
    const kv = this.need();
    await kv.lpush(this.k.history(id), JSON.stringify(e));
    await kv.ltrim(this.k.history(id), 0, HISTORY_KEEP - 1);
  }

  /** The person's row, or an error if they aren't invited (or were removed). */
  private async person(id: string) {
    const p = await this.need().hgetall(this.k.person(id));
    if (!p || (p.plan !== "prepaid" && p.plan !== "unlimited"))
      throw new CreditError("That person isn't on the list any more.");
    return {
      plan: p.plan as Plan,
      credit: Number(p.micros ?? 0) || 0,
      name: this.unlock(p.name),
      email: this.unlock(p.email),
    };
  }

  async invite(
    email: string,
    name: string,
    plan: Plan,
    today: string,
  ): Promise<{ id: string; credit: number }> {
    const kv = this.need();
    const clean = normalEmail(email);
    if (this.isAdmin(clean))
      throw new CreditError("That's an owner account: it can always sign in.");
    const id = this.idOf(clean);
    const existing = await kv.hgetall(this.k.person(id));
    if (
      existing &&
      (existing.plan === "prepaid" || existing.plan === "unlimited")
    )
      throw new CreditError("This email is already on the list.");
    const { start } = await this.settings();
    const credit = plan === "prepaid" ? start : 0;
    await kv.hset(this.k.person(id), {
      plan,
      micros: credit,
      name: this.lock(name.trim() || clean.split("@")[0]),
      email: this.lock(clean),
      since: today,
    });
    await kv.sadd(this.k.people(), id);
    await this.record(
      id,
      plan === "prepaid" && credit
        ? { d: today, k: "start", a: credit }
        : { d: today, k: "invite", p: plan },
    );
    return { id, credit };
  }

  /** Adds (or, with a minus amount, takes away) credit. Returns the micro-dollars now left. */
  async topUp(id: string, micros: number, today: string) {
    if (!Number.isInteger(micros) || micros === 0)
      throw new CreditError("Enter an amount.");
    const who = await this.person(id);
    const left = await this.need().hincrby(this.k.person(id), "micros", micros);
    await this.record(id, { d: today, k: "topup", a: micros });
    return { ...who, left };
  }

  /** Sets credit to an exact amount. */
  async setCredit(id: string, micros: number, today: string) {
    if (!Number.isInteger(micros)) throw new CreditError("Enter an amount.");
    const who = await this.person(id);
    await this.need().hset(this.k.person(id), { micros });
    await this.record(id, { d: today, k: "set", a: micros, was: who.credit });
    return { ...who, left: micros, was: who.credit };
  }

  async setPlan(id: string, plan: Plan, today: string) {
    const who = await this.person(id);
    if (who.plan === plan) return { ...who, left: who.credit };
    await this.need().hset(this.k.person(id), { plan });
    await this.record(id, { d: today, k: "plan", p: plan });
    return { ...who, plan, left: who.credit };
  }

  async rename(id: string, name: string, today: string) {
    const clean = name.trim();
    if (!clean) throw new CreditError("Enter a name.");
    const who = await this.person(id);
    await this.need().hset(this.k.person(id), {
      name: this.lock(clean.slice(0, 40)),
    });
    await this.record(id, { d: today, k: "rename" });
    return { ...who, name: clean, left: who.credit };
  }

  /** Takes someone off the list: they can't use the app from their next message. Their sheet stays theirs. */
  async remove(id: string) {
    const who = await this.person(id);
    const kv = this.need();
    await kv.srem(this.k.people(), id);
    await kv.del(this.k.person(id), this.k.history(id), this.k.total(id));
    return { ...who, left: who.credit };
  }

  /**
   * The first time the owner opens the page: everyone on the old ALLOWED_EMAILS list is added as
   * Unlimited (as they were), and from then on this store alone decides who may sign in.
   */
  private async adoptLegacy(today: string) {
    const s = await this.settings();
    if (s.ready) return;
    for (const email of this.legacy) {
      if (this.isAdmin(email)) continue;
      try {
        await this.invite(email, email.split("@")[0], "unlimited", today);
      } catch (err) {
        if (!(err instanceof CreditError)) throw err; // already invited: fine
      }
    }
    await this.saveSettings(s);
  }

  // ---- the record in one owner's sheet -----------------------------------------------------------
  // The app can write only to the sheet of the owner who is using it. One owner's sheet keeps the whole
  // record: changes another owner makes wait here (locked) until the keeper next opens the page.

  /** The id of the owner whose sheet keeps the record; the first owner to ask becomes it. */
  async keeper(ownerEmail: string): Promise<string> {
    const kv = this.need();
    const r = await kv.hgetall(this.k.record());
    if (typeof r?.keeper === "string" && r.keeper) return r.keeper;
    const id = this.idOf(ownerEmail);
    await kv.hset(this.k.record(), { keeper: id });
    return id;
  }

  async setKeeper(ownerEmail: string): Promise<void> {
    await this.need().hset(this.k.record(), { keeper: this.idOf(ownerEmail) });
  }

  /** True once a day (Bangkok): time for a snapshot of everyone's credit in the keeper's sheet. */
  async snapshotDue(today: string): Promise<boolean> {
    const r = await this.need().hgetall(this.k.record());
    return r?.snap !== today;
  }

  async markSnapshot(today: string): Promise<void> {
    await this.need().hset(this.k.record(), { snap: today });
  }

  async queueRecord(row: unknown): Promise<void> {
    const kv = this.need();
    await kv.lpush(this.k.pending(), this.lock(JSON.stringify(row)));
    await kv.ltrim(this.k.pending(), 0, 999);
  }

  /** The waiting records, oldest first, and how many were read (to drop them once written). */
  async pendingRecords<T>(): Promise<{ rows: T[]; count: number }> {
    const raw = await this.need().lrange(this.k.pending(), 0, -1);
    const rows = raw.flatMap((r) => {
      try {
        return [JSON.parse(this.unlock(r)) as T];
      } catch {
        return [];
      }
    });
    return { rows: rows.reverse(), count: raw.length };
  }

  /** Drops the `count` oldest waiting records (records added meanwhile stay). */
  async dropRecords(count: number): Promise<void> {
    if (count > 0) await this.need().ltrim(this.k.pending(), 0, -(count + 1));
  }

  async waitingRecords(): Promise<number> {
    return this.kv ? Number(await this.kv.llen(this.k.pending())) || 0 : 0;
  }

  /** Keeps the free database from being archived for lack of use (a daily scheduled call). */
  async keepAlive(): Promise<boolean> {
    if (!this.kv) return false;
    await this.kv.ping();
    return true;
  }
}
