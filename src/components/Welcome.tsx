"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, messageOf } from "./api";
import { DeliveryFields, EatingFields, type ProfileValues } from "./ProfileFields";

type Mode = "guest" | "signup" | "login";

export function Welcome() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("guest");
  const [profile, setProfile] = useState<ProfileValues>({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500, address: "" });
  const [account, setAccount] = useState({ name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") await api("/api/auth/login", "POST", { email: account.email, password: account.password });
      else await api(`/api/auth/${mode}`, "POST", { ...profile, ...(mode === "signup" ? account : {}) });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  const text = (key: keyof typeof account) => ({ value: account[key], required: true, onChange: (e: { target: { value: string } }) => setAccount({ ...account, [key]: e.target.value }) });

  return (
    <main className="welcome">
      <section className="pitch">
        <p className="brand">twiggy <b>genie</b></p>
        <h1>Tell it what you can’t eat. Then just ask for dinner.</h1>
        <p>Genie finds the food, checks every dish against your diet and allergies, and never orders until you say yes.</p>
      </section>
      <form className="hanging" onSubmit={submit}><div className="ticket welcome-ticket">
        <div className="tabs" role="group" aria-label="How do you want to start?">
          {([["guest", "Try it now"], ["signup", "Sign up"], ["login", "Log in"]] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => { setMode(key); setError(""); }}>{label}</button>
          ))}
        </div>
        {mode !== "guest" && (
          <div className="columns">
            {mode === "signup" && <label className="field wide">Name<input {...text("name")} maxLength={60} autoComplete="name" /></label>}
            <label className="field wide">Email<input type="email" {...text("email")} autoComplete="email" /></label>
            <label className="field wide">Password<input type="password" {...text("password")} minLength={mode === "signup" ? 8 : undefined} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
              {mode === "signup" && <small>At least 8 characters</small>}
            </label>
          </div>
        )}
        {mode !== "login" && <><EatingFields value={profile} onChange={(eating) => setProfile({ ...profile, ...eating })} /><DeliveryFields value={profile} onChange={setProfile} detailed={mode === "signup"} /></>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "One moment…" : { guest: "Start ordering", signup: "Create account", login: "Log in" }[mode]}</button>
        {mode === "guest" && <p className="note">No account needed. This is a demo, so no real food or money is involved.</p>}
      </div></form>
      <Example />
    </main>
  );
}

/** Shows the idea before asking for anything: a dish, and the checks that came with it. */
function Example() {
  return (
    <figure className="example">
      <div className="hanging">
        <div className="ticket">
          <p className="ticket-title">Royal Co 19</p>
          <ul className="lines">
            <li><div><span>Schezwan Fried Rice</span><small className="kitchen-note">Allergy: no peanut</small><small>Has soy</small></div><span className="fixed-quantity">1</span><span className="amount">₹228</span></li>
          </ul>
          <ul className="stamps">
            {["no peanut listed", "all veg", "within ₹300"].map((check) => <li key={check} className="stamp"><span aria-hidden>✓</span>{check}</li>)}
          </ul>
        </div>
      </div>
      <figcaption>An example. Every order comes with its checks, and the kitchen gets your allergy note.</figcaption>
    </figure>
  );
}
