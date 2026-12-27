import { getCurrentUser } from "@/lib/ds/auth";
import { subscribe } from "@/lib/ds/live";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/v1/stream — Server-Sent Events: a "change" event whenever data of the person's current client changes.
 * The page then re-renders from the server (router.refresh()), which re-applies every permission check, so the event
 * itself carries no data. Keep-alive every 25 s, as in the old portal.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.mustChangePassword) return new Response("Not signed in", { status: 401 });
  const enc = new TextEncoder();
  let unsub: (() => void) | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream({
    async start(controller) {
      const write = (s: string) => {
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          /* stream closed */
        }
      };
      write("retry: 5000\n\n");
      unsub = await subscribe(user.client.ids ?? [user.client.id], () => write("event: change\ndata: {}\n\n"));
      ping = setInterval(() => write(": keep-alive\n\n"), 25_000);
      req.signal.addEventListener("abort", () => {
        unsub?.();
        if (ping) clearInterval(ping);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      unsub?.();
      if (ping) clearInterval(ping);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
