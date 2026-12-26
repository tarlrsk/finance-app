import { phoneErrorSchema } from "@/lib/chat-protocol";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// An error only the phone saw, written to the server log so it can be explained later. Nothing is stored,
// and who it was isn't logged.
export async function POST(req: Request) {
  try {
    await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = phoneErrorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  console.error("phone error " + JSON.stringify(parsed.data));
  return new Response(null, { status: 204 });
}
