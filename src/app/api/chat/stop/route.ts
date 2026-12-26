import { stopRequestSchema } from "@/lib/chat-protocol";
import { creditStore } from "@/lib/server/credit";
import { requestStop } from "@/lib/server/stop";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// The Stop button: ends the person's own reply, so the AI stops writing (and costing). See server/stop.ts.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = stopRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    await requestStop(
      { kv: creditStore().kv, person: user.access.id },
      parsed.data.replyId,
    );
  } catch (err) {
    console.error("stop failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Couldn't stop it." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
