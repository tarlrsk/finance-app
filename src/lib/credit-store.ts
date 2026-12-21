// Who may use the app and how much AI credit they have, kept in a small key-value store (Upstash Redis).
// Only the server uses this. Nothing here is money data from anyone's sheet: it is invites, a credit
// number per person, and a short top-up history.
//
// Emails are never stored readable: a person is known by an id made from their email with the app's
// secret (HMAC), and their name and email are stored locked (AES-GCM) so the owner's page can show them.
//
//   fc:settings              hash  rate · start · warn · ready
//   fc:people                set   ids of everyone invited ("p" + 23 hex characters)
//   fc:person:<id>           hash  plan · credit (satang) · name (locked) · email (locked) · since · seen
//   fc:used:<id>:<YYYY-MM>   int   satang of AI used that month (deletes itself after ~13 months)
//   fc:history:<id>          list  last 100 changes, newest first (the owner's sheet keeps them all)
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import {
  DEFAULT_SETTINGS,
  normalEmail,
  satangFor,
  toBaht,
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
  sadd(key: string, member: string): Promise<unknown>;
  srem(key: string, member: string): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
  del(...keys: string[]): Promise<unknown>;
  lpush(key: string, ...values: string[]): Promise<unknown>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<unknown[]>;
  ping(): Promise<unknown>;
}

export const HISTORY_KEEP = 100;
const USED_TTL = 400 * 24 * 60 * 60; // a month's "used" counter lives ~13 months

export type Access =
  | { allowed: false; reason: "not-invited" | "unavailable" }
  | {
      allowed: true;
      admin: boolean;
      id: string | null; // null: no store (local development)
      plan: Plan;
      credit: number | null; // satang left; null = unlimited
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
    used: (id: string, month: string) => `${this.p}used:${id}:${month}`,
    history: (id: string) => `${this.p}history:${id}`,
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
      rate: num(s?.rate, DEFAULT_SETTINGS.rate),
      start: num(s?.start, DEFAULT_SETTINGS.start),
      warn: num(s?.warn, DEFAULT_SETTINGS.warn),
      ready: s?.ready === "1" || s?.ready === 1,
    };
  }

  async saveSettings(s: CreditSettings): Promise<void> {
    if (!(s.rate > 0 && s.rate <= 1000))
      throw new CreditError("Rate must be between 1 and 1000.");
    if (!(s.start >= 0) || !(s.warn >= 0))
      throw new CreditError("Amounts can't be negative.");
    await this.need().hset(this.k.settings(), {
      rate: s.rate,
      start: Math.round(s.start),
      warn: Math.round(s.warn),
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
          credit: plan === "prepaid" ? Number(person.credit ?? 0) || 0 : null,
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
      left: access.credit === null ? null : toBaht(access.credit),
      used: toBaht(used),
      low: toBaht(access.settings.warn),
    };
  }

  /**
   * Takes one reply's cost off a prepaid person's credit and adds it to this month's use (everyone,
   * owners included, so the page shows what each person costs). Returns the satang left, or null.
   */
  async charge(
    access: Extract<Access, { allowed: true }>,
    usd: number,
    month: string,
  ): Promise<number | null> {
    if (!this.kv || !access.id) return null;
    const satang = satangFor(usd, access.settings.rate);
    if (!satang) return access.credit;
    const used = this.k.used(access.id, month);
    const [left] = await Promise.all([
      access.plan === "prepaid"
        ? this.kv.hincrby(this.k.person(access.id), "credit", -satang)
        : Promise.resolve(null),
      this.kv.incrby(used, satang).then(() => this.kv!.expire(used, USED_TTL)),
    ]);
    return left;
  }

  // ---- the owner's page -----------------------------------------------------------------------------

  /** Everyone: owners first, then invited people by name. Also takes in the old allow list once. */
  async list(
    month: string,
    today: string,
    ownerEmails: string[],
  ): Promise<PersonRow[]> {
    const kv = this.need();
    await this.adoptLegacy(today);
    const ids = (await kv.smembers(this.k.people())).map(String);
    const rows = await Promise.all(
      ids.map(async (id): Promise<PersonRow | null> => {
        const [p, used] = await Promise.all([
          kv.hgetall(this.k.person(id)),
          kv.get(this.k.used(id, month)),
        ]);
        if (!p || (p.plan !== "prepaid" && p.plan !== "unlimited")) return null;
        const plan = p.plan as Plan;
        return {
          id,
          name: this.unlock(p.name) || "(no name)",
          email: this.unlock(p.email),
          admin: false,
          plan,
          left: plan === "prepaid" ? toBaht(Number(p.credit ?? 0) || 0) : null,
          used: toBaht(Number(used) || 0),
          since: typeof p.since === "string" ? p.since : undefined,
          seen: Boolean(p.seen),
        };
      }),
    );
    const owners = await Promise.all(
      ownerEmails.map(async (email): Promise<PersonRow> => {
        const id = this.idOf(email);
        const used = await kv.get(this.k.used(id, month));
        return {
          id,
          name: "You",
          email,
          admin: true,
          plan: "unlimited",
          left: null,
          used: toBaht(Number(used) || 0),
          seen: true,
        };
      }),
    );
    const people = rows
      .filter((r): r is PersonRow => r !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...owners, ...people];
  }

  async history(id: string): Promise<HistoryEntry[]> {
    const raw = await this.need().lrange(
      this.k.history(id),
      0,
      HISTORY_KEEP - 1,
    );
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
      credit: Number(p.credit ?? 0) || 0,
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
      throw new CreditError("This email is already invited.");
    const { start } = await this.settings();
    const credit = plan === "prepaid" ? start : 0;
    await kv.hset(this.k.person(id), {
      plan,
      credit,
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

  /** Adds (or, with a minus amount, takes away) credit. Returns the satang now left. */
  async topUp(id: string, satang: number, today: string) {
    if (!Number.isInteger(satang) || satang === 0)
      throw new CreditError("Enter an amount.");
    const who = await this.person(id);
    const left = await this.need().hincrby(this.k.person(id), "credit", satang);
    await this.record(id, { d: today, k: "topup", a: satang });
    return { ...who, left };
  }

  /** Sets credit to an exact amount. */
  async setCredit(id: string, satang: number, today: string) {
    if (!Number.isInteger(satang)) throw new CreditError("Enter an amount.");
    const who = await this.person(id);
    await this.need().hset(this.k.person(id), { credit: satang });
    await this.record(id, { d: today, k: "set", a: satang, was: who.credit });
    return { ...who, left: satang, was: who.credit };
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
    await kv.del(this.k.person(id), this.k.history(id));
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

  /** Keeps the free database from being archived for lack of use (a daily scheduled call). */
  async keepAlive(): Promise<boolean> {
    if (!this.kv) return false;
    await this.kv.ping();
    return true;
  }
}
