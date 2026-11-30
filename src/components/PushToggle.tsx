"use client";
import { useEffect, useState } from "react";

function b64ToBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type State = "unsupported" | "ios-install" | "off" | "on" | "denied" | "busy" | "failed";

// Notifications on this device. Shown as a banner under the inbox header until they are on,
// because without a subscription nothing reaches the phone while the app is closed.
export default function PushToggle({ variant = "banner" }: { variant?: "banner" | "settings" }) {
  const [state, setState] = useState<State>("busy");
  const [tested, setTested] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator)) return setState("unsupported");
      const reg = await navigator.serviceWorker.register("/sw.js");
      if (!("PushManager" in window)) {
        // iOS only allows web push once the app is added to the Home Screen.
        const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /macintosh/i.test(navigator.userAgent));
        return setState(ios ? "ios-install" : "unsupported");
      }
      if (Notification.permission === "denied") return setState("denied");
      const sub = Notification.permission === "granted" ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        // Re-send in case the server lost it; cheap and idempotent.
        const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...sub.toJSON(), quiet: true }) });
        return setState(r.ok ? "on" : "failed");
      }
      setState("off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function enable() {
    setState("busy");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await (await fetch("/api/push/key")).json();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      setState(r.ok ? "on" : "failed");
    } catch { setState("failed"); }
  }

  async function disable() {
    setState("busy");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    setState("off");
  }

  async function test() {
    setTested("Sending…");
    const r = await fetch("/api/push/test", { method: "POST" });
    const j = await r.json().catch(() => ({}));
    setTested(r.ok ? `Sent to ${j.sent} device${j.sent === 1 ? "" : "s"}. It should arrive in a few seconds.` : (j.error ?? "Couldn't send"));
  }

  const msg: Partial<Record<State, string>> = {
    off: "Notifications are off on this device, so new messages won't reach you when the app is closed.",
    failed: "Couldn't turn on notifications. Try again, and check this site is allowed to send notifications.",
    denied: "Notifications are blocked for this app. Allow them in your phone's settings for this app (or this site in your browser), then reopen it.",
    "ios-install": "On iPhone, notifications only work from the Home Screen app: tap Share, then Add to Home Screen, open the app from there and turn notifications on.",
  };

  if (variant === "banner") {
    const text = msg[state];
    if (!text) return null;
    const canEnable = state === "off" || state === "failed";
    return (
      <div className="mx-3 mb-2 rounded-xl border border-warn/60 bg-panel px-3 py-2.5 text-sm flex items-center gap-3">
        <span className="flex-1">{text}</span>
        {canEnable && <button onClick={enable} className="shrink-0 px-3 h-9 rounded-full bg-accent text-accent-ink font-medium">Turn on</button>}
      </div>
    );
  }

  // Settings page: full status with on/off and a test.
  return (
    <div className="space-y-2 text-sm">
      <div>{state === "on" ? "Notifications are on for this device." : state === "busy" ? "Checking…" : state === "unsupported" ? "This browser can't receive notifications." : msg[state]}</div>
      <div className="flex gap-2">
        {(state === "off" || state === "failed") && <button onClick={enable} className="px-4 h-9 rounded-full bg-accent text-accent-ink font-medium">Turn on</button>}
        {state === "on" && <button onClick={test} className="px-4 h-9 rounded-full bg-accent text-accent-ink font-medium">Send a test</button>}
        {state === "on" && <button onClick={disable} className="px-4 h-9 rounded-full bg-panel-2">Turn off</button>}
      </div>
      {tested && <div className="text-muted">{tested}</div>}
    </div>
  );
}
