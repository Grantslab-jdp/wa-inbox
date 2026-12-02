"use client";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/browser";

export type LiveStatus = "connecting" | "live" | "offline";

/**
 * A realtime subscription that heals itself, plus a catch-up fetch as a safety net.
 *
 * Phones freeze background apps: the websocket dies and the login token can expire while frozen,
 * after which the channel errors out and (before this) nothing ever re-subscribed, so the screen
 * stopped updating until a reload. Here we:
 *  - re-subscribe with a fresh token after any error, with backoff;
 *  - reconnect whenever the app comes back to the foreground or the network returns;
 *  - run `catchUp` (a plain fetch) on every (re)connect, so nothing that arrived in the gap is missed;
 *  - poll `catchUp` while visible: every 30s when live, every 5s while realtime is down.
 */
export function useLive(
  key: string,
  bind: (ch: RealtimeChannel) => RealtimeChannel,
  catchUp: () => Promise<void> | void,
): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const bindRef = useRef(bind);
  const catchRef = useRef(catchUp);
  bindRef.current = bind;
  catchRef.current = catchUp;

  useEffect(() => {
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let gen = 0;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let live = false;
    let lastCatch = 0;
    let hiddenAt = 0;
    let catching = false;

    const runCatchUp = async () => {
      if (catching || disposed) return;
      catching = true;
      lastCatch = Date.now();
      try { await catchRef.current(); } catch (e) { console.warn("catch-up failed", e); } finally { catching = false; }
    };

    const connect = async () => {
      if (disposed) return;
      const my = ++gen;
      if (retry) { clearTimeout(retry); retry = null; }
      if (ch) { const old = ch; ch = null; sb.removeChannel(old); }
      live = false;
      setStatus("connecting");
      try {
        // A token that expired while the app was asleep makes realtime reject the channel; refresh first.
        let { data } = await sb.auth.getSession();
        if (data.session && (data.session.expires_at ?? 0) * 1000 < Date.now() + 60_000) {
          ({ data } = await sb.auth.refreshSession());
        }
        if (data.session) await sb.realtime.setAuth(data.session.access_token);
      } catch (e) { console.warn("realtime auth", e); }
      if (disposed || my !== gen) return;
      const channel = bindRef.current(sb.channel(`${key}-${my}-${Math.random().toString(36).slice(2, 8)}`));
      ch = channel;
      channel.subscribe((s, err) => {
        if (disposed || my !== gen) return;
        if (s === "SUBSCRIBED") {
          live = true; attempts = 0; setStatus("live");
          runCatchUp(); // anything that arrived between the page loading and now
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          console.warn("realtime", s, err);
          live = false;
          setStatus(navigator.onLine ? "connecting" : "offline");
          const delay = Math.min(30_000, 1000 * 2 ** attempts++);
          if (!retry) retry = setTimeout(() => { retry = null; connect(); }, delay);
        }
      });
    };

    const onVisible = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      runCatchUp();
      // After more than a few seconds in the background the socket is often silently dead: start fresh.
      if (!live || (hiddenAt && Date.now() - hiddenAt > 15_000)) connect();
      hiddenAt = 0;
    };
    const onOnline = () => { runCatchUp(); connect(); };
    const onOffline = () => setStatus("offline");
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) { runCatchUp(); connect(); } };

    connect();
    const poll = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastCatch > (live ? 30_000 : 5_000)) runCatchUp();
    }, 2500);

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      clearInterval(poll);
      if (ch) sb.removeChannel(ch);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [key]);

  return status;
}

/** A small line under a header while live updates are down, so a stale screen is never silent. */
export function LiveNotice({ status }: { status: LiveStatus }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (status === "live") { setShow(false); return; }
    const t = setTimeout(() => setShow(true), 4000); // ignore the normal second or two of connecting
    return () => clearTimeout(t);
  }, [status]);
  if (!show) return null;
  return (
    <div className="px-4 py-1 text-[11px] text-warn">
      {status === "offline" ? "You're offline. Messages will appear when you're back." : "Reconnecting… checking for new messages every few seconds."}
    </div>
  );
}
