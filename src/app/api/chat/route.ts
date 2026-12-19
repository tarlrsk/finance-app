import Anthropic from "@anthropic-ai/sdk";
import { chatRequestSchema, type ChatEvent } from "@/lib/chat-protocol";
import { AuthError, authErrorResponse, requireUser } from "@/lib/server/user";

// Step 1: a plain streaming reply, no tools yet. Step 2 adds model routing
// (Haiku for quick notes, Sonnet for questions), tools, rules and sheet context.
const MODEL = "claude-haiku-5-5";

const SYSTEM = `You are a friendly personal finance assistant inside a chat app used by a small group of friends in Thailand.
Reply in the language the user writes in (Thai or English). Amounts are in Thai baht (THB, ฿).
Keep replies short and warm, like a chat message, not an essay.
Logging expenses is not connected yet in this version of the app: if the user tries to record a transaction, say that recording will arrive soon and that nothing was saved.
Never claim to have saved, changed or read any data.`;

function bangkokToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  }).format(new Date());
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The AI key is not set up correctly.";
  if (err instanceof Anthropic.RateLimitError) return "Too many requests right now. Try again in a minute.";
  if (err instanceof Anthropic.APIError && err.status === 529) return "The AI is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIError) return `The AI request failed (${err.status ?? "network"}).`;
  return "Something went wrong.";
}

export async function POST(req: Request) {
  try {
    await requireUser(req);
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    throw err;
  }

  const parsed = chatRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "ANTHROPIC_API_KEY is not set on the server" }, { status: 500 });
  }

  const client = new Anthropic();
  const encoder = new TextEncoder();
  const send = (c: ReadableStreamDefaultController<Uint8Array>, e: ChatEvent) =>
    c.enqueue(encoder.encode(JSON.stringify(e) + "\n"));

  const stream = client.messages.stream(
    {
      model: MODEL,
      max_tokens: 8000,
      output_config: { effort: "low" },
      system: `${SYSTEM}\n\nToday is ${bangkokToday()} (Asia/Bangkok).`,
      messages: parsed.data.messages,
    },
    { signal: req.signal },
  );

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        stream.on("text", (text) => send(controller, { type: "text", text }));
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          send(controller, { type: "error", message: "The AI declined to answer this one." });
        } else if (final.stop_reason === "max_tokens") {
          send(controller, { type: "error", message: "The reply was cut off." });
        }
        send(controller, { type: "done" });
      } catch (err) {
        if (!req.signal.aborted) {
          console.error("chat stream failed", err);
          send(controller, { type: "error", message: friendlyError(err) });
        }
      } finally {
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}
