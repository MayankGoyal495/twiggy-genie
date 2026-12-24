"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { PublicUser } from "@/server/http";
import { api, messageOf } from "./api";
import { DeliveryFields, EatingFields, type ProfileValues } from "./ProfileFields";

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }} aria-label={title}>
      <div className="dialog-body">
        <header><h2>{title}</h2><button type="button" className="quiet" onClick={() => ref.current?.close()}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

export function ProfileDialog({ user, onSaved, onClose }: { user: PublicUser; onSaved: (user: PublicUser) => void; onClose: () => void }) {
  const [profile, setProfile] = useState<ProfileValues>({ diet: user.diet, allergens: user.allergens, city: user.city, budget: user.budget, address: user.address });
  const [error, setError] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      onSaved(await api<PublicUser>("/api/profile", "PUT", profile));
      onClose();
    } catch (e) { setError(messageOf(e)); }
  }
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <form onSubmit={save}>
        <EatingFields value={profile} onChange={(eating) => setProfile({ ...profile, ...eating })} />
        <DeliveryFields value={profile} onChange={setProfile} detailed />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Save</button>
      </form>
    </Dialog>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/mcp`;
  // The header goes through env because some clients split arguments at spaces.
  const config = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Order from Claude or Cursor" onClose={onClose}>
      <p>Twiggy is also an MCP server, so other assistants can order for you with the same safety checks.</p>
      <p className="mono">{url}</p>
      {!token && <button className="primary" onClick={() => api<{ token: string }>("/api/tokens", "POST", {}).then((r) => setToken(r.token), (e) => setError(messageOf(e)))}>Create my access token</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {token && (
        <>
          <p>Paste this into the MCP settings file of Claude Desktop or Cursor. The token gives access to your cart and orders for 60 days and won’t be shown again.</p>
          <pre>{config}</pre>
          <button className="primary" onClick={() => navigator.clipboard.writeText(config).then(() => setCopied(true), () => setError("Could not copy. Select the text and copy it yourself."))}>{copied ? "Copied" : "Copy settings"}</button>
        </>
      )}
    </Dialog>
  );
}
