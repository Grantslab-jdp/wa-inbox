import type { Message } from "./types";

// Columns the thread needs. client_id lives in raw (set by /api/send) so no schema change was needed.
export const MSG_COLS =
  "id, conversation_id, wamid, direction, type, body, media_mime, media_filename, media_path, status, error, sent_by_email, sent_at, client_id:raw->>client_id";

const RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

/** Realtime rows carry the whole record (raw included); fetched rows carry client_id directly. */
export function normalise(row: Message & { raw?: { client_id?: string } | null }): Message {
  const { raw, ...m } = row;
  return { ...m, client_id: m.client_id ?? raw?.client_id ?? null };
}

/**
 * Merge saved rows into what's on screen: replaces optimistic bubbles once their saved row arrives
 * (by client_id or wamid), never lets a late or stale copy move ticks backwards, keeps time order.
 */
export function mergeMessages(prev: Message[], incoming: Message[]): Message[] {
  if (!incoming.length) return prev;
  const byId = new Map(prev.map((m) => [m.id, m]));
  const saved = new Map<string, Message>();
  for (const raw of incoming) { const r = normalise(raw); saved.set(r.id, r); }
  const clientIds = new Set<string>(), wamids = new Set<string>();
  for (const r of saved.values()) { if (r.client_id) clientIds.add(r.client_id); if (r.wamid) wamids.add(r.wamid); }
  // Drop optimistic bubbles whose saved row has arrived.
  for (const [id, m] of byId) {
    if (m.local && ((m.client_id && clientIds.has(m.client_id)) || (m.wamid && wamids.has(m.wamid)))) byId.delete(id);
  }
  let changed = byId.size !== prev.length;
  for (const r of saved.values()) {
    const cur = byId.get(r.id);
    if (!cur) { byId.set(r.id, r); changed = true; continue; }
    const next = { ...cur, ...r };
    if (r.status !== "failed" && (RANK[cur.status ?? ""] ?? 0) > (RANK[r.status ?? ""] ?? 0)) next.status = cur.status;
    if (!same(cur, next)) { byId.set(r.id, next); changed = true; }
  }
  // Nothing new: keep the same array so React doesn't re-render on every quiet poll.
  if (!changed) return prev;
  return [...byId.values()].sort((a, b) => a.sent_at.localeCompare(b.sent_at));
}

function same(a: Message, b: Message) {
  return a.status === b.status && a.body === b.body && a.media_path === b.media_path && a.media_mime === b.media_mime
    && a.wamid === b.wamid && JSON.stringify(a.error) === JSON.stringify(b.error);
}
