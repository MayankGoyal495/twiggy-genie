"use client";

import { useEffect, useState } from "react";
import type { Order } from "@/mcp/server";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const LABELS: Record<Order["status"], string> = {
  PLACED: "Order sent", ACCEPTED: "Restaurant accepted", PREPARING: "Cooking", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};
export const statusLabel = (status: Order["status"]) => LABELS[status];
export const isFinished = (order: Order) => order.status === "DELIVERED" || order.status === "CANCELLED";

/** Keeps an order current. The server pushes each change; nothing is polled from the browser. */
export function useLiveOrder(initial: Order | null) {
  const [order, setOrder] = useState(initial);
  const id = order && !isFinished(order) ? order.order_id : undefined;
  useEffect(() => {
    if (!id) return;
    const source = new EventSource(`/api/orders/${id}/events`);
    source.onmessage = (event) => {
      const next = JSON.parse(event.data) as Order;
      setOrder((current) => (current?.order_id === next.order_id ? next : current));
      if (isFinished(next)) source.close();
    };
    return () => source.close();
  }, [id]);
  // Visible while the user is in another tab.
  useEffect(() => { document.title = order && !isFinished(order) ? `${LABELS[order.status]} | Twiggy Genie` : "Twiggy Genie"; }, [order]);
  return [order, setOrder] as const;
}

/** The order in one line, for the chat. The ticket has the full timeline. */
export function Progress({ order }: { order: Order }) {
  const reached = STEPS.findIndex((step) => step === order.status);
  return (
    <div className="progress" role="status">
      <b>{LABELS[order.status]}</b>
      {reached >= 0 && <span aria-hidden>{STEPS.map((step, i) => <i key={step} className={i <= reached ? "reached" : ""} />)}</span>}
    </div>
  );
}

export function Timeline({ order }: { order: Order }) {
  const times = new Map(order.timeline.map((t) => [t.status, new Date(t.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })]));
  const steps = order.status === "CANCELLED" ? order.timeline.map((t) => t.status) : STEPS;
  return (
    <ol className="timeline" aria-live="polite">
      {steps.map((step) => (
        <li key={step} className={step === order.status ? "now" : times.has(step) ? "done" : ""} aria-current={step === order.status ? "step" : undefined}>
          <span>{LABELS[step]}</span><time>{times.get(step) ?? ""}</time>
        </li>
      ))}
    </ol>
  );
}
