"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { GroupView } from "@/server/group";
import { api, messageOf, rupees } from "./api";
import { EatingFields, type Eating } from "./ProfileFields";

/** A friend's page in a group order. They see a menu made safe for them, not for the host. */
export function FriendMenu({ code, initial }: { code: string; initial: GroupView }) {
  const [view, setView] = useState(initial);
  const [name, setName] = useState("");
  const [eating, setEating] = useState<Eating>({ diet: "veg", allergens: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const joined = view.me !== null;

  async function run(work: () => Promise<GroupView>) {
    setBusy(true);
    setError("");
    try { setView(await work()); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!joined) return;
    const timer = setInterval(() => { if (!document.hidden) api<GroupView>(`/api/group/${code}`).then(setView, (e) => setError(messageOf(e))); }, 5000);
    return () => clearInterval(timer);
  }, [joined, code]);

  if (!view.me) {
    const join = (event: FormEvent) => { event.preventDefault(); void run(() => api<GroupView>(`/api/group/${code}`, "POST", { name, ...eating })); };
    return (
      <main className="friend">
        <h1>{view.host} is ordering from {view.restaurant}</h1>
        <p>Add your own dishes. We only offer you what you can eat.</p>
        <form className="ticket" onSubmit={join}>
          <label className="field">Your name<input required maxLength={20} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label>
          <EatingFields value={eating} onChange={setEating} />
          <p className="note">{view.host} will see your name, diet and allergies on the order. Other friends won’t see your diet or allergies.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>Join and see the menu</button>
        </form>
      </main>
    );
  }

  const safe = view.dishes.filter((d) => d.safe_for_you);
  const blocked = view.dishes.filter((d) => !d.safe_for_you);
  const setQuantity = (dish_id: string, quantity: number) => void run(() => api<GroupView>(`/api/group/${code}/items`, "POST", { dish_id, quantity }));
  return (
    <main className="friend">
      <h1>{view.restaurant}</h1>
      <p>Hi {view.me.name}. {safe.length} dishes are fine for you. {view.host} pays and places the order.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="friend-columns">
        <ul className="menu">
          {safe.map((d) => (
            <li key={d.dish_id}>
              <div><b>{d.name}</b><small>{rupees(d.price)}, spice {d.spice_level} of 5</small></div>
              {d.my_quantity > 0 ? (
                <div className="stepper">
                  <button aria-label={`One less ${d.name}`} disabled={busy} onClick={() => setQuantity(d.dish_id, d.my_quantity - 1)}>−</button>
                  <span>{d.my_quantity}</span>
                  <button aria-label={`One more ${d.name}`} disabled={busy || d.my_quantity >= 10} onClick={() => setQuantity(d.dish_id, d.my_quantity + 1)}>+</button>
                </div>
              ) : <button disabled={busy} aria-label={`Add ${d.name}`} onClick={() => setQuantity(d.dish_id, 1)}>Add</button>}
            </li>
          ))}
          {blocked.length > 0 && (
            <li className="blocked"><details><summary>{blocked.length} dishes left out for you</summary>
              <ul>{blocked.map((d) => <li key={d.dish_id}>{d.name}: {d.blocked_because.join(", ")}</li>)}</ul></details></li>
          )}
        </ul>
        <div className="ticket">
          <p className="ticket-title">Everyone’s order</p>
          <ul className="lines">{view.items.map((i, n) => <li key={n}><div><span>{i.name}</span><small>for {i.for}</small></div><span className="fixed-quantity">{i.quantity}</span></li>)}</ul>
        </div>
      </div>
    </main>
  );
}
