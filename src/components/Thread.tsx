"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useLive, LiveNotice } from "@/lib/live";
import { MSG_COLS, mergeMessages } from "@/lib/messages";
import { dayLabel, displayName, msgTime, prettyNumber, remaining } from "@/lib/format";
import { windowClosesAt } from "@/lib/window";
import type { Conversation, Draft, Member, Message, WaNumber } from "@/lib/types";
import DraftCard from "./DraftCard";
import ContactPanel from "./ContactPanel";
import { AdSourceCard } from "./AdSource";
import { labelColour } from "@/lib/labels";
import { Avatar } from "./Inbox";
import MessageBubble from "./MessageBubble";
import TemplatePicker from "./TemplatePicker";
import QuickReplies from "./QuickReplies";
import AttachSheet from "./AttachSheet";

type Outgoing = { text: string; draftId?: string | null } | { template: { name: string; language: string; params: string[]; preview: string } };

export default function Thread({ conversation, number, initial, me, members, initialDraft }: {
  conversation: Conversation; number: WaNumber; initial: Message[]; me: string; members: Member[]; initialDraft: Draft | null;
}) {
  const [draft, setDraft] = useState<Draft | null>(initialDraft);
  const [drafting, setDrafting] = useState(false);
  const editingDraft = useRef<string | null>(null);
  const [conv, setConv] = useState(conversation);
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  // Outgoing messages go one at a time, in order, but you never wait on them to keep typing.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const outgoing = useRef(new Map<string, Outgoing>()); // local bubble id -> what to (re)send
  const lastSend = useRef({ text: "", at: 0 });
  const goneDrafts = useRef(new Set<string>()); // drafts used or dismissed here; don't let a refetch bring them back
  const [error, setError] = useState<string | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showQuick, setShowQuick] = useState(false);
  const [showContact, setShowContact] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [expanded, setExpanded] = useState(false);

  // Grow the message box with its text (field-sizing isn't in iOS Safari), up to the CSS max-height.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text, expanded]);

  const closesAt = windowClosesAt(conv.last_inbound_at);
  const open = closesAt !== null && now < closesAt;

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  const mainRef = useRef<HTMLElement>(null);
  const stick = useRef(true);
  // Stay pinned to the newest message while images load, unless the user has scrolled up to read.
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onScroll = () => { stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    Array.from(el.children).forEach((c) => ro.observe(c));
    el.addEventListener("scroll", onScroll);
    return () => { ro.disconnect(); el.removeEventListener("scroll", onScroll); };
  }, [messages.length]);
  useEffect(() => { if (stick.current) bottom.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  // Mark as read (and send blue ticks) when opened and whenever a new message arrives while viewing.
  const unread = conv.unread_count;
  useEffect(() => {
    if (unread > 0 && document.visibilityState === "visible") {
      fetch("/api/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: conv.id }) });
    }
  }, [unread, conv.id]);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const merge = (rows: Message[]) => setMessages((prev) => mergeMessages(prev, rows));
  const showDraft = (d: Draft | null) => {
    if (d && (goneDrafts.current.has(d.id) || d.id === editingDraft.current)) return;
    setDraft(d);
  };

  // Live updates for this chat, with a catch-up fetch on every (re)connect and a slow poll as a safety net.
  const live = useLive(`thread-${conv.id}`,
    (ch) => ch
      .on("postgres_changes", { event: "*", schema: "public", table: "wa_messages", filter: `conversation_id=eq.${conv.id}` },
        (p) => { if ((p.new as Message)?.id) merge([p.new as Message]); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "wa_conversations", filter: `id=eq.${conv.id}` },
        (p) => setConv((c) => ({ ...c, ...(p.new as Conversation) })))
      .on("postgres_changes", { event: "*", schema: "public", table: "wa_drafts", filter: `conversation_id=eq.${conv.id}` },
        (p) => {
          const d = p.new as Draft;
          if (!d?.id) return;
          if (d.status === "pending" || d.status === "error") { showDraft(d); setDrafting(false); }
          else setDraft((cur) => (cur?.id === d.id ? null : cur));
        }),
    async () => {
      const sb = supabaseBrowser();
      // Everything since the newest message we already have (with a margin for clock skew and late writes),
      // so a long sleep can't leave a gap; plus the newest 100 to pick up tick changes on recent messages.
      const saved = messagesRef.current.filter((m) => !m.local);
      const newest = saved.length ? saved[saved.length - 1].sent_at : null;
      const since = newest ? new Date(new Date(newest).getTime() - 5 * 60_000).toISOString() : null;
      const [{ data: msgs }, { data: gap }, { data: c }, { data: d }] = await Promise.all([
        sb.from("wa_messages").select(MSG_COLS).eq("conversation_id", conv.id).order("sent_at", { ascending: false }).limit(100),
        since
          ? sb.from("wa_messages").select(MSG_COLS).eq("conversation_id", conv.id).gte("sent_at", since).order("sent_at").limit(1000)
          : Promise.resolve({ data: null }),
        sb.from("wa_conversations").select("*").eq("id", conv.id).single(),
        sb.from("wa_drafts").select("*").eq("conversation_id", conv.id)
          .in("status", ["pending", "error"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      merge([...((gap ?? []) as Message[]), ...((msgs ?? []) as Message[])]);
      if (c) setConv(c as Conversation);
      if (!drafting) showDraft((d as Draft) ?? null);
    });

  // Show the message straight away as "sending", then swap in the saved row when the server confirms.
  function deliver(localId: string, clientId: string) {
    const what = outgoing.current.get(localId);
    if (!what) return;
    setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, local: "sending", local_error: undefined } : m)));
    queue.current = queue.current.then(async () => {
      try {
        const r = await fetch("/api/send", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId: conv.id, clientId, ...what }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `Send failed (${r.status})`);
        outgoing.current.delete(localId);
        if (j.message) merge([j.message as Message]);
        else setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, local: undefined, status: "sent", wamid: j.wamid } : m)));
      } catch (e) {
        const msg = e instanceof TypeError
          ? "Couldn't confirm it went (connection dropped). Retry is safe: it won't send twice."
          : (e as Error).message;
        setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, local: "failed", local_error: msg } : m)));
      }
    });
  }

  function sendOut(what: Outgoing, preview: string, type: string) {
    const clientId = crypto.randomUUID();
    const localId = `local-${clientId}`;
    outgoing.current.set(localId, what);
    const bubble: Message = {
      id: localId, conversation_id: conv.id, wamid: null, direction: "out", type, body: preview,
      media_mime: null, media_filename: null, media_path: null, status: null, error: null,
      sent_by_email: me, sent_at: new Date().toISOString(), client_id: clientId, local: "sending",
    };
    stick.current = true;
    setMessages((prev) => [...prev, bubble]);
    deliver(localId, clientId);
  }

  function retry(m: Message) { if (m.client_id) deliver(m.id, m.client_id); }
  function discard(m: Message) {
    const what = outgoing.current.get(m.id);
    outgoing.current.delete(m.id);
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    // Put unsent text back in the box so nothing is lost.
    if (what && "text" in what && !text.trim()) setText(what.text);
  }

  function sendText(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || !open) return;
    // Belt and braces against a double tap or a held Enter key.
    if (lastSend.current.text === t && Date.now() - lastSend.current.at < 3000) return;
    lastSend.current = { text: t, at: Date.now() };
    const draftId = editingDraft.current;
    editingDraft.current = null;
    // Sending anything resolves the pending draft on the server; hide it here now.
    if (draft) goneDrafts.current.add(draft.id);
    if (draftId) goneDrafts.current.add(draftId);
    setText(""); setDraft(null); setExpanded(false);
    sendOut({ text: t, draftId }, t, "text");
  }

  function sendDraft() {
    if (!draft?.body) return;
    const d = draft;
    goneDrafts.current.add(d.id);
    setDraft(null);
    sendOut({ text: d.body!, draftId: d.id }, d.body!, "text");
  }

  async function requestDraft() {
    setDrafting(true);
    setError(null);
    try {
      const r = await fetch("/api/agent/draft", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: conv.id }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't draft a reply");
      // The new draft also arrives over realtime; fetch it directly in case realtime is slow.
      const { data } = await supabaseBrowser().from("wa_drafts").select("*").eq("id", j.draftId).single();
      if (data) setDraft(data as Draft);
    } catch (e) {
      setError((e as Error).message);
    } finally { setDrafting(false); }
  }

  async function closeDraft() {
    if (!draft) return;
    const id = draft.id;
    goneDrafts.current.add(id);
    setDraft(null);
    await supabaseBrowser().from("wa_drafts")
      .update({ status: "dismissed", resolved_at: new Date().toISOString(), resolved_by: me }).eq("id", id);
  }

  const name = displayName(conv);
  let lastDay = "";

  return (
    <div className="h-dvh flex flex-col max-w-2xl mx-auto">
      <header className="shrink-0 bg-bg/95 backdrop-blur border-b border-line pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-3 px-2 h-14">
          <Link href="/" className="p-2 text-muted" aria-label="Back to inbox">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
          </Link>
          <button onClick={() => setShowContact(true)} className="flex items-center gap-3 min-w-0 flex-1 text-left" aria-label="Contact details">
            <Avatar name={name} size={36} />
            <div className="min-w-0">
              <div className="truncate font-medium leading-tight">{name}</div>
              <div className="truncate text-xs text-muted">
                {conv.contact_name ? prettyNumber(conv.wa_id) + " · " : ""}{number?.label}
                {conv.assigned_to && ` · ${conv.assigned_to === me ? "You" : members.find((m) => m.email === conv.assigned_to)?.display_name ?? conv.assigned_to}`}
              </div>
            </div>
          </button>
          <button onClick={() => setShowContact(true)} className="shrink-0 px-3 text-sm text-muted">Details</button>
        </div>
        {conv.source && <AdSourceCard source={conv.source} />}
        <LiveNotice status={live} />
        {conv.labels.length > 0 && (
          <div className="flex gap-1.5 px-4 pt-1 overflow-x-auto">
            {conv.labels.map((l) => (
              <span key={l} className="text-[11px] px-2 py-0.5 rounded-full text-bg font-medium whitespace-nowrap" style={{ background: labelColour(l) }}>{l}</span>
            ))}
          </div>
        )}
        <div className={`px-4 py-1.5 text-xs ${open ? "text-accent" : "text-warn"}`}>
          {open
            ? `Reply window open, ${remaining(closesAt! - now)} left`
            : conv.last_inbound_at
              ? "Reply window closed. Only approved templates can be sent until they message again."
              : "They haven't messaged this number yet. Only approved templates can be sent."}
        </div>
      </header>

      <main ref={mainRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {messages.map((m) => {
          const day = dayLabel(m.sent_at);
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id}>
              {showDay && <div className="text-center my-3"><span className="text-xs text-muted bg-panel rounded-full px-3 py-1">{day}</span></div>}
              <MessageBubble m={m} me={me} time={msgTime(m.sent_at)} onRetry={retry} onDiscard={discard} />
            </div>
          );
        })}
        <div ref={bottom} />
      </main>

      <footer className="shrink-0 border-t border-line bg-bg px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {error && <p className="text-danger text-sm px-2 pb-2">{error}</p>}
        {open && (
          <DraftCard draft={draft} drafting={drafting} sending={false}
            onSend={sendDraft}
            onEdit={() => {
              if (!draft?.body) return;
              setText(draft.body); editingDraft.current = draft.id; setDraft(null);
              if (window.matchMedia("(max-width: 767px)").matches) setExpanded(true);
            }}
            onDismiss={closeDraft} onRetry={requestDraft} />
        )}
        {open ? (
          <form onSubmit={sendText} className="flex flex-col gap-1 md:flex-row md:items-end md:gap-1.5">
            <input ref={fileInput} type="file" hidden
              accept="image/jpeg,image/png,video/mp4,application/pdf,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ""; }} />
            {/* On phones the tools sit on their own row so the message box gets the full width below them. */}
            <div className="flex items-center gap-1.5">
              <IconButton label="Attach a photo or file" onClick={() => fileInput.current?.click()}>
                <path d="M21 12.5l-8.5 8.5a5 5 0 01-7-7L14 5.5a3.5 3.5 0 015 5L10.5 19a2 2 0 01-3-3L15 8.5" />
              </IconButton>
              <IconButton label="Quick replies" onClick={() => setShowQuick(true)}>
                <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
              </IconButton>
              <IconButton label="Draft a reply" onClick={requestDraft}>
                <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
              </IconButton>
              <IconButton label="Send a template" onClick={() => setShowTemplates(true)}>
                <path d="M4 4h16v16H4z" /><path d="M8 9h8M8 13h8M8 17h5" />
              </IconButton>
              <button type="button" onClick={() => setExpanded(true)} aria-label="Edit full screen" title="Edit full screen"
                className="md:hidden ml-auto shrink-0 h-11 px-3 rounded-full text-muted text-sm flex items-center gap-1.5 active:bg-panel">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
                Expand
              </button>
            </div>
            <div className="flex items-end gap-1.5 md:flex-1">
              <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder="Message"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) { e.preventDefault(); sendText(); } }}
                className="flex-1 min-w-0 resize-none max-h-[45dvh] md:max-h-40 rounded-2xl bg-panel border border-line px-4 py-2.5 text-base leading-snug outline-none focus:border-accent" />
              <SendButton disabled={!text.trim()} />
            </div>
          </form>
        ) : (
          <button onClick={() => setShowTemplates(true)} className="w-full h-11 rounded-full bg-panel text-text font-medium">
            Send a template
          </button>
        )}
      </footer>

      {expanded && open && (
        <FullEditor text={text} setText={setText} name={name} sending={false} error={error}
          onSend={() => sendText()} onClose={() => setExpanded(false)} />
      )}

      {showContact && (
        <ContactPanel conv={conv} members={members} me={me}
          onChange={(p) => setConv((c) => ({ ...c, ...p }))} onClose={() => setShowContact(false)} />
      )}

      {showQuick && (
        <QuickReplies pnid={conv.phone_number_id} firstName={(conv.contact_name ?? "").split(" ")[0]}
          onClose={() => setShowQuick(false)}
          onPick={(t) => { setText((cur) => (cur ? cur + " " : "") + t); setShowQuick(false); }} />
      )}

      {file && (
        <AttachSheet file={file} conversationId={conv.id} pnid={conv.phone_number_id}
          onClose={() => setFile(null)} onDone={(m) => { setFile(null); if (m) { stick.current = true; merge([m]); } }} />
      )}

      {showTemplates && (
        <TemplatePicker pnid={conv.phone_number_id} sending={false} onClose={() => setShowTemplates(false)}
          onSend={(t) => { setShowTemplates(false); sendOut({ template: t }, t.preview, "template"); }} />
      )}
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className="shrink-0 h-11 w-10 rounded-full text-muted flex items-center justify-center active:bg-panel">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
    </button>
  );
}

function SendButton({ disabled, onClick }: { disabled: boolean; onClick?: () => void }) {
  return (
    <button type={onClick ? "button" : "submit"} onClick={onClick} disabled={disabled} aria-label="Send"
      className="shrink-0 h-11 w-11 rounded-full bg-accent text-accent-ink flex items-center justify-center disabled:opacity-40">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M3 20.5l18-8.5L3 3.5v6.6l12 1.9-12 1.9z" /></svg>
    </button>
  );
}

// Full-screen editor for phones, so a long reply (often an agent draft) can be read and edited whole.
// Sized to the visual viewport so the text stays above the on-screen keyboard on iOS and Android.
function FullEditor({ text, setText, name, sending, error, onSend, onClose }: {
  text: string; setText: (t: string) => void; name: string; sending: boolean; error: string | null;
  onSend: () => void; onClose: () => void;
}) {
  const [vp, setVp] = useState<{ top: number; height: number } | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const update = () => setVp({ top: v.offsetTop, height: v.height });
    update();
    v.addEventListener("resize", update);
    v.addEventListener("scroll", update);
    return () => { v.removeEventListener("resize", update); v.removeEventListener("scroll", update); };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-x-0 z-50 flex flex-col bg-bg" role="dialog" aria-label="Edit reply"
      style={vp ? { top: vp.top, height: vp.height } : { top: 0, height: "100dvh" }}>
      <div className="shrink-0 flex items-center gap-2 px-2 h-14 border-b border-line pt-[env(safe-area-inset-top)] box-content">
        <button type="button" onClick={onClose} className="p-2 text-muted" aria-label="Back to the chat">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium leading-tight">Edit reply</div>
          <div className="truncate text-xs text-muted">To {name} · {text.trim() ? `${text.length} characters` : "empty"}</div>
        </div>
        <SendButton disabled={sending || !text.trim()} onClick={onSend} />
      </div>
      {error && <p className="shrink-0 text-danger text-sm px-4 pt-2">{error}</p>}
      <textarea ref={ref} value={text} onChange={(e) => setText(e.target.value)} placeholder="Message"
        className="flex-1 min-h-0 w-full resize-none bg-bg px-4 py-3 text-base leading-relaxed outline-none" />
    </div>
  );
}
