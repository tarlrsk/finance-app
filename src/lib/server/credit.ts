import "server-only";
import { Redis } from "@upstash/redis";
import { CreditStore, type Kv } from "@/lib/credit-store";
import { todayBangkok } from "@/lib/finance/dates";

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/** Owners: always allowed, never limited, and the only ones who can open the People & AI credit page. */
export const adminEmails = () => list(process.env.ADMIN_EMAILS);

let cached: CreditStore | undefined;

/**
 * The store for invites and AI credit. Upstash's settings are added by Vercel when the database is
 * connected (KV_REST_API_URL / KV_REST_API_TOKEN, or the UPSTASH_REDIS_REST_* names). Without them
 * (local development), the old ALLOWED_EMAILS list decides who may sign in and nobody is limited.
 */
export function creditStore(): CreditStore {
  if (cached) return cached;
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  const kv =
    url && token
      ? // Upstash reads values back as JSON where it can ("400" → 400); the store handles both.
        (new Redis({ url, token }) as unknown as Kv)
      : null;
  if (kv && !process.env.AUTH_SECRET)
    throw new Error("AUTH_SECRET is needed to keep emails locked in Upstash");
  cached = new CreditStore({
    kv,
    secret: process.env.AUTH_SECRET ?? "",
    admins: adminEmails(),
    legacyAllowed: list(process.env.ALLOWED_EMAILS),
  });
  return cached;
}

export const thisMonth = (today = todayBangkok()) => today.slice(0, 7);
