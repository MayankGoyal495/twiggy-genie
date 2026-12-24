"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isDynamicToolUIPart, isTextUIPart, type UIMessage } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { pendingConfirmation } from "@/agent/consent";
import type { ToolOutput } from "@/agent/tools";
import type { Cart, Order, PlaceResult } from "@/mcp/server";
import type { PublicUser } from "@/server/http";
import { api, rupees, words } from "./api";
import { ConnectDialog, ProfileDialog } from "./Dialogs";
import { Timeline, useLiveOrder } from "./OrderStatus";
import { DIET_LABELS } from "./ProfileFields";
import { Ticket, type Group } from "./Ticket";
import { Trace } from "./Trace";

interface GenieProps { user: PublicUser; initialCart: Cart; initialMessages: UIMessage[]; initialOrder: Order | null; initialGroup: Group | null; usual: string | null }

/** All successful tool results in a message, newest first. */
function results(message: UIMessage | undefined) {
  return (message?.parts ?? []).filter(isDynamicToolUIPart).toReversed().flatMap((part) => {
    const output = part.state === "output-available" ? (part.output as ToolOutput) : undefined;
    return output?.ok ? [{ tool: part.toolName, data: output.data }] : [];
  });
}
const CART_TOOLS = ["add_to_cart", "view_cart", "preview_order"];
const contents = (cart: Pick<Cart, "items">) => cart.items.map((i) => `${i.dish_id}:${i.for}:${i.quantity}`).sort().join();

export function Genie({ user: initialUser, initialCart, initialMessages, initialOrder, initialGroup, usual }: GenieProps) {
  const router = useRouter();
  const [user, setUser] = useState(initialUser);
  const [cart, setCart] = useState(initialCart);
  const [group, setGroup] = useState(initialGroup);
  const [order, setOrder] = useLiveOrder(initialOrder);
  const [dialog, setDialog] = useState<"profile" | "connect" | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(async () => {
    const [nextCart, { group: nextGroup }] = await Promise.all([api<Cart>("/api/cart"), api<{ group: Group | null }>("/api/group")]);
    setCart(nextCart);
    setGroup(nextGroup);
  }, []);

  const { messages, setMessages, sendMessage, status, error, clearError } = useChat({
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages: all, body }) => ({ body: { text: all.at(-1)!.parts.find(isTextUIPart)?.text ?? "", ...body } }),
    }),
    onFinish: () => { void refreshCart().catch(() => undefined); },
  });
  const busy = status === "submitted" || status === "streaming";
  const last = messages.at(-1);

  // The ticket follows the conversation as each tool result streams in.
  const latest = last?.role === "assistant" ? results(last)[0] : undefined;
  const latestKey = JSON.stringify(latest);
  useEffect(() => {
    if (!busy || !latest) return;
    if (CART_TOOLS.includes(latest.tool)) setCart(latest.data as unknown as Cart);
    if (latest.tool === "place_order" && (latest.data as unknown as PlaceResult).order) {
      setOrder((latest.data as unknown as PlaceResult).order);
      setCart((c) => ({ ...c, items: [], restaurant: null, total: 0, checks: [] }));
      setGroup(null);
    }
    if (latest.tool === "cancel_order" || latest.tool === "track_order") setOrder(latest.data as unknown as Order);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- latestKey stands for latest
  }, [latestKey, busy]);

  // Friends change the cart from their own phones.
  useEffect(() => {
    if (!group || busy) return;
    const timer = setInterval(() => { if (!document.hidden) void refreshCart().catch(() => undefined); }, 4000);
    return () => clearInterval(timer);
  }, [group, busy, refreshCart]);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);

  const shown = results(last).find((r) => r.tool === "preview_order")?.data as Cart | undefined;
  const isSecondAsk = results(last).some((r) => r.tool === "place_order");
  const awaitingYes = !busy && pendingConfirmation(messages) !== undefined && (isSecondAsk || (shown !== undefined && contents(shown) === contents(cart)));

  const send = (message: string, body?: object) => {
    if (busy || !message.trim()) return;
    clearError();
    void sendMessage({ text: message.trim() }, { body });
    setTicketOpen(false);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); send(text); if (!busy) setText(""); };

  async function startOver() {
    if (messages.length > 0 && !window.confirm("Start over? This clears the chat and the ticket.")) return;
    await api("/api/chat", "DELETE");
    setMessages([]);
    await refreshCart();
  }

  const vegetarian = user.diet === "veg" || user.diet === "jain";
  const ideas = [usual && `My usual ${usual}`, "Something spicy under ₹300, within 40 minutes", vegetarian ? "A light dinner without dairy" : "Chicken for two", "A dessert under ₹200"].filter(Boolean) as string[];
  const count = cart.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="app">
      <header className="bar">
        <p className="brand">twiggy <b>genie</b></p>
        <button className="profile-chip" onClick={() => setDialog("profile")}>
          {DIET_LABELS[user.diet]}{user.allergens.length > 0 && <>, <b>no {user.allergens.map(words).join(", ")}</b></>}<span className="chip-city">{user.city}</span>
        </button>
        <nav>
          <button className="quiet" onClick={() => setDialog("connect")}>Use in Claude</button>
          <button className="quiet" onClick={() => void startOver()}>Start over</button>
          <button className="quiet" onClick={() => void api("/api/auth/logout", "POST", {}).then(() => router.refresh())}>Log out</button>
        </nav>
      </header>

      <main className="chat">
        <div className="messages" role="log" aria-label="Conversation">
          {messages.length === 0 && (
            <div className="hello">
              <h1>What are you hungry for{user.is_guest ? "" : `, ${user.name.split(" ")[0]}`}?</h1>
              <div className="ideas">{ideas.map((idea) => <button key={idea} onClick={() => send(idea)}>{idea}</button>)}</div>
            </div>
          )}
          {messages.map((message) => (
            <article key={message.id} className={message.role === "user" ? "said" : "reply"} aria-label={message.role === "user" ? "You" : "Genie"}>
              {message.parts.map((part, i) => {
                if (isTextUIPart(part)) return part.text.trim() ? <p key={i}>{part.text.replaceAll("**", "").trim()}</p> : null;
                if (!isDynamicToolUIPart(part)) return null;
                const placed = part.toolName === "place_order" && part.state === "output-available" ? (part.output as ToolOutput) : undefined;
                const isLive = placed?.ok && order && (placed.data as unknown as PlaceResult).order?.order_id === order.order_id;
                return <div key={part.toolCallId}><Trace part={part} />{isLive && <Timeline order={order} />}</div>;
              })}
            </article>
          ))}
          {status === "submitted" && <p className="thinking" role="status">Genie is thinking…</p>}
          {error && <p className="error" role="alert">{error.message.startsWith("{") ? (JSON.parse(error.message).error?.message ?? "Please try again.") : error.message}</p>}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={submit}>
          <input aria-label="Message Genie" placeholder={awaitingYes ? "Say yes to order, or change something" : "Ask for food…"} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} autoComplete="off" />
          <button className="send" disabled={busy || !text.trim()}>Send</button>
        </form>
      </main>

      <aside className={ticketOpen ? "rail rail-open" : "rail"} aria-label="Your order">
        <button className="rail-close quiet" onClick={() => setTicketOpen(false)}>Back to chat</button>
        <Ticket cart={cart} order={order} group={group} busy={busy} awaitingYes={awaitingYes} isSecondAsk={isSecondAsk} onCart={setCart} onOrder={setOrder} onGroup={setGroup}
          onReview={() => send("Review my order", { action: "preview" })} onPlace={() => send("Yes, place the order")} />
      </aside>
      {(count > 0 || order) && !ticketOpen && (
        <button className="ticket-tab" onClick={() => setTicketOpen(true)}>{count > 0 ? <>Ticket: {count} {count === 1 ? "item" : "items"}, {rupees(cart.total)}</> : "See your order"}</button>
      )}

      {dialog === "profile" && <ProfileDialog user={user} onClose={() => setDialog(null)} onSaved={(next) => { setUser(next); void refreshCart(); }} />}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
