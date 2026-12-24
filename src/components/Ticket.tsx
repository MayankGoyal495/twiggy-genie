"use client";

import { useState, useSyncExternalStore } from "react";
import type { Cart, Order } from "@/mcp/server";
import { api, messageOf, rupees } from "./api";
import { isFinished, statusLabel, Timeline } from "./OrderStatus";

export interface Group { code: string; friends: string[] }

interface TicketProps {
  cart: Cart;
  order: Order | null;
  group: Group | null;
  busy: boolean;
  /** True when the user has been shown exactly this cart and asked to confirm it. */
  awaitingYes: boolean;
  /** True for a large order that has been agreed to once and needs a second yes. */
  isSecondAsk: boolean;
  onCart: (cart: Cart) => void;
  onOrder: (order: Order | null) => void;
  onGroup: (group: Group | null) => void;
  onReview: () => void;
  onPlace: () => void;
}

/** The order as a kitchen ticket. Every stamp is a check made by the server. */
export function Ticket(props: TicketProps) {
  const { cart, order } = props;
  if (cart.items.length > 0) return <CartTicket {...props} />;
  if (order) return <OrderTicket order={order} onOrder={props.onOrder} />;
  return (
    <div className="ticket ticket-empty">
      <p className="ticket-title">No order yet</p>
      <p>Ask Genie for something. Your dishes, total and safety checks print here.</p>
    </div>
  );
}

function CartTicket({ cart, group, busy, awaitingYes, isSecondAsk, onCart, onGroup, onReview, onPlace }: TicketProps) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const blocked = cart.checks.some((c) => !c.ok && (c.check === "allergens" || c.check === "diet") && !c.detail.includes("do not list"));

  async function change(work: () => Promise<void>) {
    setSaving(true);
    setError("");
    try { await work(); } catch (e) { setError(messageOf(e)); } finally { setSaving(false); }
  }
  const setQuantity = (dish_id: string, quantity: number) =>
    change(async () => onCart(await api<Cart>("/api/cart", "POST", { dish_id, quantity, mode: "set" })));

  return (
    <div className="ticket">
      <p className="ticket-title">{cart.restaurant?.name}</p>
      <p className="ticket-sub">{cart.restaurant?.cuisine}, about {cart.eta_minutes} min</p>
      <ul className="lines">
        {cart.items.map((item) => (
          <li key={item.dish_id + item.for}>
            <div>
              <span>{item.name}</span>
              {item.for !== "you" && <small>for {item.for}</small>}
            </div>
            {item.for === "you" ? (
              <div className="stepper">
                <button aria-label={`One less ${item.name}`} disabled={saving || busy} onClick={() => setQuantity(item.dish_id, item.quantity - 1)}>−</button>
                <span>{item.quantity}</span>
                <button aria-label={`One more ${item.name}`} disabled={saving || busy} onClick={() => setQuantity(item.dish_id, item.quantity + 1)}>+</button>
              </div>
            ) : <span className="fixed-quantity">{item.quantity}</span>}
            <span className="amount">{rupees(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
      <ul className="stamps" aria-label="Safety checks">
        {cart.checks.map((c) => (
          <li key={c.check + c.detail} className={c.ok ? "stamp" : "stamp stamp-bad"}><span aria-hidden>{c.ok ? "✓" : "!"}</span>{c.detail}<span className="sr">{c.ok ? " (passed)" : " (needs attention)"}</span></li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      {awaitingYes
        ? <button className="primary" disabled={busy || saving} onClick={onPlace}>{isSecondAsk ? `Yes, order all ${rupees(cart.total)}` : `Place order, ${rupees(cart.total)}`}</button>
        : <button className="primary" disabled={busy || saving || blocked} onClick={onReview}>Review order</button>}
      <GroupSection group={group} onOpen={() => change(async () => onGroup((await api<{ group: Group }>("/api/group", "POST", {})).group))}
        onClose={() => change(async () => { await api("/api/group", "DELETE"); onGroup(null); onCart(await api<Cart>("/api/cart")); })} />
    </div>
  );
}

const noChanges = () => () => undefined;

function GroupSection({ group, onOpen, onClose }: { group: Group | null; onOpen: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  // The server does not know the address the visitor used, so it renders the link without one.
  const origin = useSyncExternalStore(noChanges, () => window.location.origin, () => "");
  if (!group) return <button className="quiet wide" onClick={onOpen}>Order with friends</button>;
  const link = `${origin}/g/${group.code}`;
  return (
    <div className="group">
      <p><b>Group order is open.</b> {group.friends.length > 0 ? `Joined: ${group.friends.join(", ")}.` : "Share the link so friends can add their own dishes."} Each dish is checked for the person eating it.</p>
      <div className="row">
        <input readOnly aria-label="Group order link" value={link} onFocus={(e) => e.target.select()} />
        <button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <button className="quiet" onClick={onClose}>Close group and remove friends’ dishes</button>
    </div>
  );
}

function OrderTicket({ order, onOrder }: { order: Order; onOrder: (order: Order | null) => void }) {
  const [error, setError] = useState("");
  return (
    <div className="ticket">
      <p className="ticket-title">{order.restaurant}</p>
      <p className="ticket-sub">{order.order_id}</p>
      <ul className="lines">
        {order.items.map((item) => (
          <li key={item.dish_id + item.for}>
            <div><span>{item.name}</span>{item.for !== "you" && <small>for {item.for}</small>}</div>
            <span className="fixed-quantity">{item.quantity}</span>
            <span className="amount">{rupees(item.unit_price * item.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="total"><span>Total</span><span>{rupees(order.total)}</span></p>
      <p className={`big-stamp ${order.status === "CANCELLED" ? "stamp-bad" : ""}`} key={order.status}>{statusLabel(order.status)}</p>
      <Timeline order={order} />
      <p className="note">To {order.delivery_address}. Demo orders run on a fast clock and finish in under 3 minutes.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {order.can_cancel && <button className="quiet wide" onClick={() => api<Order>(`/api/orders/${order.order_id}/cancel`, "POST", {}).then(onOrder, (e) => setError(messageOf(e)))}>Cancel order</button>}
      {isFinished(order) && <button className="quiet wide" onClick={() => onOrder(null)}>Clear ticket</button>}
    </div>
  );
}
