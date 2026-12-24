"use client";

import { useState, useSyncExternalStore } from "react";
import type { Cart, Order } from "@/mcp/server";
import { rupees, words } from "./api";
import { Stepper } from "./Dish";
import { MenuDialog } from "./Menu";
import { isFinished, Progress, statusLabel, Timeline } from "./OrderStatus";

export interface Group { code: string; friends: string[] }

interface TicketProps {
  cart: Cart;
  order: Order | null;
  group: Group | null;
  busy: boolean;
  problem: string;
  /** True when the user has been shown exactly this cart and asked to confirm it. */
  awaitingYes: boolean;
  /** True for a large order that has been agreed to once and needs a second yes. */
  isSecondAsk: boolean;
  quantityOf: (dishId: string) => number;
  onQuantity: (dishId: string, quantity: number) => void;
  onReview: () => void;
  onPlace: () => void;
  onOpenGroup: () => void;
  onCloseGroup: () => void;
  onCancel: (orderId: string) => void;
  onClear: () => void;
}

/** The order as a kitchen ticket. Every stamp is a check made by the server. */
export function Ticket(props: TicketProps) {
  const { cart, order } = props;
  return (
    <div className="hanging">
      {cart.items.length > 0 && order && !isFinished(order) && <div className="earlier">Your order from {order.restaurant}<Progress order={order} /></div>}
      {cart.items.length > 0 ? <CartTicket {...props} /> : order ? <OrderTicket {...props} order={order} /> : (
        <div className="ticket ticket-empty">
          <p className="ticket-title">No order yet</p>
          <p>Add a dish or ask Genie. Your dishes, total and safety checks print here.</p>
        </div>
      )}
    </div>
  );
}

function CartTicket({ cart, group, busy, problem, awaitingYes, isSecondAsk, quantityOf, onQuantity, onReview, onPlace, onOpenGroup, onCloseGroup }: TicketProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const blocked = cart.checks.some((c) => !c.ok && (c.check === "allergens" || c.check === "diet") && !c.detail.includes("do not list"));
  return (
    <div className="ticket">
      <p className="ticket-title">{cart.restaurant?.name}</p>
      <p className="ticket-sub">{cart.restaurant?.cuisine}, about {cart.eta_minutes} min</p>
      <ul className="lines">
        {cart.items.map((item) => (
          <li key={item.dish_id + item.for}>
            <div><span>{item.name}</span><LineNotes item={item} />{item.allergens.length > 0 && <small>Has {item.allergens.map(words).join(", ")}</small>}</div>
            {item.for === "you"
              ? <Stepper name={item.name} quantity={item.quantity} disabled={busy} onChange={(n) => onQuantity(item.dish_id, n)} />
              : <span className="fixed-quantity">{item.quantity}</span>}
            <span className="amount">{rupees(item.line_total)}</span>
          </li>
        ))}
        <li className="line-more"><button className="quiet" onClick={() => setMenuOpen(true)}>+ Add more from this menu</button></li>
      </ul>
      <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
      <Shares items={cart.items} />
      <ul className="stamps" aria-label="Safety checks">
        {cart.checks.map((c) => (
          <li key={c.check + c.detail} className={c.ok ? "stamp" : "stamp stamp-bad"}><span aria-hidden>{c.ok ? "✓" : "!"}</span>{c.detail}<span className="sr">{c.ok ? " (passed)" : " (needs attention)"}</span></li>
        ))}
      </ul>
      {problem && <p className="error" role="alert">{problem}</p>}
      {awaitingYes
        ? <button className="primary" disabled={busy} onClick={onPlace}>{isSecondAsk ? `Yes, order all ${rupees(cart.total)}` : `Place order, ${rupees(cart.total)}`}</button>
        : <button className="primary" disabled={busy || blocked} onClick={onReview}>Review order</button>}
      <GroupSection group={group} restaurant={cart.restaurant?.name ?? ""} disabled={busy} onOpen={onOpenGroup} onClose={onCloseGroup} />
      {menuOpen && cart.restaurant && <MenuDialog restaurant={cart.restaurant} quantityOf={quantityOf} disabled={busy} onChange={onQuantity} onClose={() => setMenuOpen(false)} />}
    </div>
  );
}

type Line = Order["items"][number];

function LineNotes({ item }: { item: Pick<Line, "for" | "kitchen_note"> }) {
  return <>{item.for !== "you" && <small>For {item.for}</small>}{item.kitchen_note && <small className="kitchen-note">{item.kitchen_note}</small>}</>;
}

/** In a group order, what each person owes. */
function Shares({ items }: { items: readonly Pick<Line, "for" | "quantity" | "unit_price">[] }) {
  const shares = new Map<string, number>();
  for (const item of items) shares.set(item.for, (shares.get(item.for) ?? 0) + item.quantity * item.unit_price);
  if (shares.size < 2) return null;
  return <ul className="shares" aria-label="What each person owes">{[...shares].map(([name, amount]) => <li key={name}><span>{name === "you" ? "You" : name}</span><span>{rupees(amount)}</span></li>)}</ul>;
}

const noChanges = () => () => undefined;

function GroupSection({ group, restaurant, disabled, onOpen, onClose }: { group: Group | null; restaurant: string; disabled: boolean; onOpen: () => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  // The server does not know the address the visitor used, so it renders the link without one.
  const origin = useSyncExternalStore(noChanges, () => window.location.origin, () => "");
  if (!group) return <button className="wide" disabled={disabled} onClick={onOpen}>Order with friends</button>;
  const link = `${origin}/g/${group.code}`;
  const invite = `I'm ordering from ${restaurant}. Add your food here: ${link}`;
  return (
    <div className="group">
      <p><b>Group order is open.</b> {group.friends.length > 0 ? `Joined: ${group.friends.join(", ")}.` : "Share the link so friends can add their own food."} Each dish is checked for the person eating it.</p>
      <div className="row">
        <a className="button" href={`https://wa.me/?text=${encodeURIComponent(invite)}`} target="_blank" rel="noreferrer">WhatsApp</a>
        <button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy link"}</button>
      </div>
      <button className="quiet" disabled={disabled} onClick={onClose}>Close group and remove friends’ dishes</button>
    </div>
  );
}

function OrderTicket({ order, busy, problem, onCancel, onClear }: TicketProps & { order: Order }) {
  return (
    <div className="ticket">
      <p className="ticket-title">{order.restaurant}</p>
      <p className="ticket-sub">{order.order_id}</p>
      <p className={`big-stamp ${order.status === "CANCELLED" ? "stamp-bad" : ""}`} key={order.status}>{statusLabel(order.status)}</p>
      <Timeline order={order} />
      <ul className="lines">
        {order.items.map((item) => (
          <li key={item.dish_id + item.for}>
            <div><span>{item.name}</span><LineNotes item={item} /></div>
            <span className="fixed-quantity">{item.quantity}</span>
            <span className="amount">{rupees(item.unit_price * item.quantity)}</span>
          </li>
        ))}
      </ul>
      <p className="total"><span>Total</span><span>{rupees(order.total)}</span></p>
      <Shares items={order.items} />
      <p className="note">To {order.delivery_address}. Demo orders run on a fast clock and finish in under 3 minutes.</p>
      {problem && <p className="error" role="alert">{problem}</p>}
      {order.can_cancel && <button className="wide" disabled={busy} onClick={() => onCancel(order.order_id)}>Cancel order</button>}
      {isFinished(order) && <button className="wide" onClick={onClear}>Clear ticket</button>}
    </div>
  );
}
