import Anthropic from "@anthropic-ai/sdk";
import { summaryRequestSchema } from "@/lib/chat-protocol";
import { toDollars } from "@/lib/credit";
import { summarizeChat } from "@/lib/finance/summary";
import { creditStore, thisMonth } from "@/lib/server/credit";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// Folds a chat's older messages into its running summary. The phone calls this quietly after a reply and
// keeps the result; nothing is stored here.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = summaryRequestSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  const credit = user.access.credit;
  if (credit !== null && credit <= 0)
    return Response.json({ error: "No AI credit left" }, { status: 402 });

  try {
    const { summary, usage } = await summarizeChat(
      new Anthropic(),
      parsed.data,
    );
    console.log(
      "ai-usage " +
        JSON.stringify({
          kind: "summary",
          ...usage,
          usd: Number(usage.usd.toFixed(5)),
        }),
    );
    let left: number | null = null;
    try {
      left = await creditStore().charge(
        user.access,
        usage.usd,
        thisMonth(),
        "summary",
      );
    } catch (err) {
      console.error(
        "credit charge failed:",
        err instanceof Error ? err.message : err,
      );
    }
    return Response.json(
      { summary, left: left === null ? null : toDollars(left) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    console.error("summary failed:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Couldn't summarise" }, { status: 502 });
  }
}
