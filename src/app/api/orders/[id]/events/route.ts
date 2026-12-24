import { requireUser, route } from "@/server/http";
import { trackOrder } from "@/server/orders";

export const maxDuration = 300;

/** Pushes the order to the browser whenever its status changes (server-sent events). */
export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { db, user } = await requireUser(request);
  const { id } = await params;
  let order = await trackOrder(db, user, id); // fails here, before streaming, if it is not theirs

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = () => controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
      try {
        send();
        while (!request.signal.aborted && order.status !== "DELIVERED" && order.status !== "CANCELLED") {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          const next = await trackOrder(db, user, id);
          if (next.status !== order.status) { order = next; send(); }
        }
        controller.close();
      } catch {
        // The browser went away, or the read failed. EventSource reconnects on its own.
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" } });
});
