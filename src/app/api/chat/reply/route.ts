import { replyRequestSchema } from "@/lib/chat-protocol";
import { creditStore } from "@/lib/server/credit";
import { deleteCopy, readCopy } from "@/lib/server/reply-copy";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// The phone missed the end of a reply (the app was in the background): gives it the copy, or deletes the
// copy once the phone has the reply. See server/reply-copy.ts.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = replyRequestSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  const { replyId, received } = parsed.data;
  try {
    const store = creditStore();
    const owner = {
      kv: store.kv,
      person: user.access.id,
      lock: (t: string) => store.lock(t),
      unlock: (t: unknown) => store.unlock(t),
    };
    if (received) {
      await deleteCopy(owner, replyId);
      return new Response(null, { status: 204 });
    }
    return Response.json(await readCopy(owner, replyId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error("reply copy failed", err instanceof Error ? err.name : "");
    return Response.json({ error: "Couldn't look it up." }, { status: 502 });
  }
}
