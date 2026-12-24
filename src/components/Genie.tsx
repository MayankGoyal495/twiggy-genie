"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isTextUIPart, type UIMessage } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { pendingConfirmation } from "@/agent/consent";
import type { Cart, Order, PlaceResult } from "@/mcp/server";
import type { Picks } from "@/server/catalog";
import type { PublicUser } from "@/server/http";
import type { PastOrder } from "@/server/orders";
import { api, ApiError, messageOf, plural, rupees, words } from "./api";
import { ConnectDialog, ProfileDialog } from "./Dialogs";
import { Home } from "./Home";
import { Message } from "./Messages";
import { useLiveOrder } from "./OrderStatus";
import { DIET_LABELS } from "./ProfileFields";
import { results } from "./results";
import { Ticket, type Group } from "./Ticket";

interface GenieProps {
  user: PublicUser;
  picks: Picks;
  pastOrders: PastOrder[];
  initialCart: Cart;
  initialMessages: UIMessage[];
  initialOrder: Order | null;
  initialGroup: Group | null;
}

const CART_TOOLS = ["add_to_cart", "view_cart", "preview_order"];
const CHANGES = ["Make it two", "Something less spicy", "Something cheaper"];
const contents = (cart: Pick<Cart, "items">) => cart.items.map((i) => `${i.dish_id}:${i.for}:${i.quantity}`).sort().join();

export function Genie({ user, picks, pastOrders, initialCart, initialMessages, initialOrder, initialGroup }: GenieProps) {
  const router = useRouter();
  const [cart, setCart] = useState(initialCart);
  const [group, setGroup] = useState(initialGroup);
  const [order, setOrder] = useLiveOrder(initialOrder);
  const [dialog, setDialog] = useState<"profile" | "connect" | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(async () => {
    const [nextCart, { group: nextGroup }] = await Promise.all([api<Cart>("/api/cart"), api<{ group: Group | null }>("/api/group")]);
    setCart(nextCart);
    setGroup(nextGroup);
  }, []);

  /** Shows on the ticket what a tool just did. */
  const follow = (result: ReturnType<typeof results>[number] | undefined) => {
    if (!result) return;
    if (CART_TOOLS.includes(result.tool)) setCart(result.data as unknown as Cart);
    if (result.tool === "place_order" && (result.data as unknown as PlaceResult).order) {
      setOrder((result.data as unknown as PlaceResult).order);
      setCart((c) => ({ ...c, items: [], restaurant: null, total: 0, checks: [] }));
      setGroup(null);
    }
    if (result.tool === "cancel_order" || result.tool === "track_order") setOrder(result.data as unknown as Order);
  };

  const { messages, setMessages, sendMessage, status } = useChat({
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages: all, body }) => ({ body: { text: all.at(-1)!.parts.find(isTextUIPart)?.text ?? "", ...body } }),
    }),
    // Placing an order is so quick that the page may never see it streaming, so the finished message counts too.
    onFinish: ({ message }) => { follow(results(message)[0]); void refreshCart().catch(() => undefined); },
    onError: (error) => setProblem(chatProblem(error)),
  });
  const chatting = status === "submitted" || status === "streaming";
  const busy = chatting || saving;
  const last = messages.at(-1);
  const thinking = chatting && !(last?.role === "assistant" && last.parts.at(-1)?.type === "text");

  // The ticket follows the conversation as each tool result streams in.
  const latest = last?.role === "assistant" ? results(last)[0] : undefined;
  const latestKey = JSON.stringify(latest);
  useEffect(() => {
    if (chatting) follow(latest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- latestKey stands for latest
  }, [latestKey, chatting]);

  // Friends change the cart from their own phones.
  useEffect(() => {
    if (!group || busy) return;
    const timer = setInterval(() => { if (!document.hidden) void refreshCart().catch(() => undefined); }, 4000);
    return () => clearInterval(timer);
  }, [group, busy, refreshCart]);

  useEffect(() => { if (messages.length > 0) end.current?.scrollIntoView({ block: "end" }); }, [messages, chatting]);

  const shown = results(last).find((r) => r.tool === "preview_order")?.data as Cart | undefined;
  const isSecondAsk = results(last).some((r) => r.tool === "place_order");
  const awaitingYes = !chatting && pendingConfirmation(messages) !== undefined && (isSecondAsk || (shown !== undefined && contents(shown) === contents(cart)));

  const send = (message: string, body?: object) => {
    if (busy || !message.trim()) return;
    setProblem("");
    setTicketOpen(false);
    void sendMessage({ text: message.trim() }, { body });
  };
  const submit = (event: FormEvent) => { event.preventDefault(); if (!busy) { send(text); setText(""); } };

  /** Every change made by hand goes through here. Reports whether it worked. */
  async function save(work: () => Promise<unknown>): Promise<boolean> {
    setSaving(true);
    setProblem("");
    try { await work(); return true; } catch (e) { setProblem(messageOf(e)); return false; } finally { setSaving(false); }
  }
  const quantityOf = (dishId: string) => cart.items.find((i) => i.dish_id === dishId && i.for === "you")?.quantity ?? 0;
  const setQuantity = (dishId: string, quantity: number, avoid: string[] = []) => save(async () => {
    const change = { dish_id: dishId, quantity, mode: "set", avoid_allergens: avoid };
    try {
      setCart(await api<Cart>("/api/cart", "POST", change));
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== "DIFFERENT_RESTAURANT") throw e;
      if (window.confirm(`${e.message} Clear the ticket and start with this dish?`)) setCart(await api<Cart>("/api/cart", "POST", { ...change, replace_cart: true }));
    }
  });
  const add = (dishId: string, avoid?: string[]) => void setQuantity(dishId, quantityOf(dishId) + 1, avoid);

  async function orderAgain(past: PastOrder) {
    for (const item of past.items) if (item.for === "you" && !(await setQuantity(item.dish_id, item.quantity))) return;
    setTicketOpen(true);
  }

  async function startOver() {
    if (messages.length > 0 && !window.confirm("Start over? This clears the chat and the ticket.")) return;
    if (!(await save(async () => { await api("/api/chat", "DELETE"); await refreshCart(); }))) return;
    setMessages([]);
    router.refresh();
  }

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="app">
      <header className="bar">
        <p className="brand">twiggy <b>genie</b></p>
        <button className="profile-chip" onClick={() => setDialog("profile")}>
          <span>{DIET_LABELS[user.diet]}{user.allergens.length > 0 && <>, <b>no {user.allergens.map(words).join(", ")}</b></>}</span><span className="chip-city">{user.city}</span><span className="chip-edit">Edit</span>
        </button>
        <nav>
          <button className="quiet" onClick={() => setDialog("connect")}>Use in Claude</button>
          <button className="quiet" onClick={() => void startOver()}>Start over</button>
          <button className="quiet" onClick={() => void save(async () => { await api("/api/auth/logout", "POST", {}); router.refresh(); })}>Log out</button>
        </nav>
      </header>

      <main className="chat">
        <div className="messages" role="log" aria-label="Conversation">
          {messages.length === 0 && <Home user={user} picks={picks} pastOrders={pastOrders} disabled={busy} quantityOf={quantityOf} onAdd={add} onOrderAgain={(past) => void orderAgain(past)} onAsk={send} />}
          {messages.map((message) => (
            <Message key={message.id} message={message} finished={!chatting || message !== last} order={order} disabled={busy} quantityOf={quantityOf} onAdd={add} />
          ))}
          {thinking && <p className="thinking" role="status">Genie is thinking…</p>}
          <div ref={end} />
        </div>
        <div className="composer">
          {problem && !ticketOpen && <p className="error" role="alert">{problem}</p>}
          {awaitingYes && !isSecondAsk && <div className="ideas">{CHANGES.map((change) => <button key={change} onClick={() => send(change)}>{change}</button>)}</div>}
          <form onSubmit={submit}>
            <input aria-label="Message Genie" placeholder={awaitingYes ? "Say yes to order, or change something" : "Ask for food…"} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} autoComplete="off" />
            <button className="send" disabled={busy || !text.trim()}>Send</button>
          </form>
        </div>
      </main>

      <aside className={ticketOpen ? "rail rail-open" : "rail"} aria-label="Your order">
        <button className="rail-close quiet" onClick={() => setTicketOpen(false)}>Back to chat</button>
        <Ticket cart={cart} order={order} group={group} busy={busy} problem={ticketOpen ? problem : ""} awaitingYes={awaitingYes} isSecondAsk={isSecondAsk}
          quantityOf={quantityOf} onQuantity={(dishId, quantity) => void setQuantity(dishId, quantity)}
          onReview={() => send("Review my order", { action: "preview" })} onPlace={() => send("Yes, place the order")}
          onOpenGroup={() => void save(async () => setGroup((await api<{ group: Group }>("/api/group", "POST", {})).group))}
          onCloseGroup={() => void save(async () => { await api("/api/group", "DELETE"); await refreshCart(); })}
          onCancel={(id) => void save(async () => setOrder(await api<Order>(`/api/orders/${id}/cancel`, "POST", {})))}
          onClear={() => { setOrder(null); router.refresh(); }} />
      </aside>
      {(count > 0 || order) && !ticketOpen && (
        <button className="ticket-tab" onClick={() => setTicketOpen(true)}>{count > 0 ? <>See ticket: {plural(count, "item")}, {rupees(cart.total)}</> : "See your order"}</button>
      )}

      {dialog === "profile" && <ProfileDialog user={user} onClose={() => setDialog(null)} onSaved={() => { router.refresh(); void refreshCart(); }} />}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

/** Refusals such as the daily limit arrive as our JSON error, with a sentence worth showing. */
function chatProblem(error: Error): string {
  try { return JSON.parse(error.message).error.message; } catch { return "I lost the connection. Your ticket is safe. Please try again."; }
}
