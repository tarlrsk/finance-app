import { creditStore } from "@/lib/server/credit";

// Called once a day by Vercel (vercel.json "crons"): one tiny request, so Upstash's free database is
// never archived for lack of use. With CRON_SECRET set, only Vercel's call is accepted.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });
  try {
    const ok = await creditStore().keepAlive();
    return Response.json({ ok });
  } catch (err) {
    console.error(
      "keep-alive failed:",
      err instanceof Error ? err.message : err,
    );
    return Response.json({ ok: false }, { status: 503 });
  }
}
