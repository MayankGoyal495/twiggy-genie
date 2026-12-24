"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { GroupView } from "@/server/group";
import { api, ApiError, messageOf, plural, rupees } from "./api";
import { MenuList } from "./Menu";
import { EatingFields, type Eating } from "./ProfileFields";

/** A friend's page in a group order. They see a menu made safe for them, not for the host. */
export function FriendMenu({ code, initial }: { code: string; initial: GroupView }) {
  const [view, setView] = useState(initial);
  const [name, setName] = useState("");
  const [eating, setEating] = useState<Eating>({ diet: "veg", allergens: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  const joined = view.me !== null;

  async function run(work: () => Promise<GroupView>) {
    setBusy(true);
    setError("");
    try { setView(await work()); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  function fail(e: unknown) {
    if (e instanceof ApiError && e.code === "NOT_FOUND") setClosed(true);
    else setError(messageOf(e));
  }

  useEffect(() => {
    if (!joined || closed) return;
    const timer = setInterval(() => { if (!document.hidden) api<GroupView>(`/api/group/${code}`).then(setView, fail); }, 5000);
    return () => clearInterval(timer);
  }, [joined, closed, code]);

  const mine = view.dishes.filter((d) => d.my_quantity > 0);
  const myTotal = mine.reduce((sum, d) => sum + d.price * d.my_quantity, 0);

  if (closed) {
    return (
      <main className="friend">
        <h1>This group order has been sent or closed</h1>
        <p>{mine.length > 0 ? `You chose ${mine.map((d) => `${d.my_quantity} × ${d.name}`).join(", ")} (${rupees(myTotal)}). Check with ${view.host} that it went through.` : `Ask ${view.host} for a new link if you still want something.`}</p>
      </main>
    );
  }

  if (!view.me) {
    const join = (event: FormEvent) => { event.preventDefault(); void run(() => api<GroupView>(`/api/group/${code}`, "POST", { name, ...eating })); };
    return (
      <main className="friend">
        <p className="brand">twiggy <b>genie</b></p>
        <h1>{view.host} is ordering from {view.restaurant}</h1>
        <p>Add your own dishes. We only offer you what you can eat.</p>
        <div className="hanging">
          <form className="ticket" onSubmit={join}>
            <label className="field">Your name<input required maxLength={20} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label>
            <EatingFields value={eating} onChange={setEating} />
            <p className="note">{view.host} will see your name, diet and allergies, and the restaurant gets an allergy note. Other friends won’t see them.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary" disabled={busy}>Join and see the menu</button>
          </form>
        </div>
      </main>
    );
  }

  const quantities = new Map(view.dishes.map((d) => [d.dish_id, d.my_quantity]));
  return (
    <main className="friend friend-menu">
      <header>
        <p className="brand">twiggy <b>genie</b></p>
        <h1>{view.restaurant}</h1>
        <p>Hi {view.me.name}. {plural(view.dishes.filter((d) => d.safe_for_you).length, "dish", "dishes")} here {view.dishes.filter((d) => d.safe_for_you).length === 1 ? "is" : "are"} fine for you.</p>
      </header>
      <section>
        {error && <p className="error" role="alert">{error}</p>}
        <MenuList dishes={view.dishes} quantityOf={(id) => quantities.get(id) ?? 0} disabled={busy}
          onChange={(dish_id, quantity) => void run(() => api<GroupView>(`/api/group/${code}/items`, "POST", { dish_id, quantity }))} />
      </section>
      <aside className="hanging">
        <div className="ticket">
          <p className="ticket-title">Your share: {rupees(myTotal)}</p>
          <p className="note">{mine.length > 0 ? `Your dishes are on the ticket. ${view.host} places the order.` : "Add a dish and it goes straight onto the shared ticket."}</p>
          {view.items.length > 0 && <ul className="lines">{view.items.map((i, n) => <li key={n}><div><span>{i.name}</span><small>For {i.for}</small></div><span className="fixed-quantity">{i.quantity}</span></li>)}</ul>}
        </div>
      </aside>
    </main>
  );
}
