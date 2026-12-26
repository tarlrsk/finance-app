import { importStatusSchema, type ImportStatus } from "@/lib/chat-protocol";
import { linesSavedSince } from "@/lib/finance/statements";
import { readImports } from "@/lib/server/sheet-store";
import { GoogleApiError, ensureSheet } from "@/lib/server/sheets";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// The connection dropped while a statement was being read: did it reach the sheet? No AI, nothing written.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }
  const parsed = importStatusSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success)
    return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const spreadsheetId =
      user.spreadsheetId ??
      (await ensureSheet(user.accessToken, undefined, { mayCreate: false }))
        .spreadsheetId;
    const imports = await readImports(user.accessToken, spreadsheetId);
    const status: ImportStatus = {
      lines: linesSavedSince(imports, parsed.data.fileHash, parsed.data.since),
    };
    return Response.json(status, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    // The phone then shows its own error, with Retry.
    if (err instanceof GoogleApiError) console.error(err.message);
    else console.error("import status failed", err);
    return Response.json(
      { error: "Couldn't read your Google Sheet." },
      { status: 502 },
    );
  }
}
