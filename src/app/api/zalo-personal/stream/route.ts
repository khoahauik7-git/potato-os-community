import { getCurrentUser } from "@/lib/auth";
import {
  ensureZaloPersonalAutoStarted,
  subscribeZaloLiveEvents,
} from "@/lib/zalo-personal";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  ensureZaloPersonalAutoStarted();

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const sendRaw = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          cleanup?.();
        }
      };

      // Initial connected signal
      sendRaw(`data: ${JSON.stringify({ type: "ready", ts: Date.now() })}\n\n`);

      const unsub = subscribeZaloLiveEvents((ev) => {
        sendRaw(`data: ${JSON.stringify(ev)}\n\n`);
      });

      const heartbeat = setInterval(() => {
        sendRaw(`: ping ${Date.now()}\n\n`);
      }, 20_000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsub();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      req.signal.addEventListener("abort", () => {
        cleanup?.();
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
