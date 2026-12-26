"use client";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useRef, useState } from "react";

type Props = { mode: "off" | "setup" | "unlock"; next: string };

async function post(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: "POST", credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  return { ok: response.ok, data: await response.json().catch(() => null) };
}

export default function UnlockPanel({ mode, next }: Props) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const [passkey, setPasskey] = useState<string | null>(null);
  const tried = useRef(false);

  async function unlock() {
    setState("busy");
    try {
      const options = await post("/unlock/options");
      if (!options.ok) throw new Error();
      const verified = await post("/unlock/verify", await startAuthentication({ optionsJSON: options.data }));
      if (!verified.ok) throw new Error();
      const destination = new URL(next, window.location.origin);
      if (destination.pathname === "/finance" && !destination.hash) destination.hash = window.location.hash;
      window.location.replace(destination.href);
    } catch {
      setState("failed");
    }
  }

  async function register() {
    setState("busy");
    try {
      const options = await post("/unlock/options?mode=register");
      if (!options.ok) throw new Error();
      const result = await post("/unlock/register", await startRegistration({ optionsJSON: options.data }));
      if (!result.ok) throw new Error();
      setPasskey(JSON.stringify(result.data.passkey));
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  // Try straight away; Safari may want a tap first, which the button covers.
  useEffect(() => {
    if (mode === "unlock" && !tried.current) {
      tried.current = true;
      void unlock();
    }
  });

  if (mode === "off") return <p className="muted">Face ID lock is not configured.</p>;
  if (mode === "setup") {
    return passkey ? <>
      <p>Passkey created. Send this to finish setup (it is a public key, not a secret):</p>
      <textarea className="passkey" readOnly value={passkey} onFocus={e => e.currentTarget.select()} />
      <button type="button" onClick={() => navigator.clipboard?.writeText(passkey)}>Copy</button>
    </> : <>
      <p>Create a Face ID passkey for this device.</p>
      <button type="button" className="primary" disabled={state === "busy"} onClick={register}>Set up Face ID</button>
      {state === "failed" && <p className="warning">Setup did not finish. Try again.</p>}
    </>;
  }
  return <>
    <button type="button" className="primary" disabled={state === "busy"} onClick={unlock}>
      {state === "busy" ? "Waiting for Face ID…" : "Unlock with Face ID"}
    </button>
    {state === "failed" && <p className="warning">Not unlocked. Tap to try again.</p>}
  </>;
}
