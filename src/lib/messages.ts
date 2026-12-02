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
  let list = prev;
  for (const raw of incoming) {
    const r = normalise(raw);
    list = list.filter((x) => !(x.local && ((r.client_id && x.client_id === r.client_id) || (r.wamid && x.wamid === r.wamid))));
    const i = list.findIndex((x) => x.id === r.id);
    if (i === -1) { list = [...list, r]; continue; }
    const cur = list[i];
    const next = { ...cur, ...r };
    if (r.status !== "failed" && (RANK[cur.status ?? ""] ?? 0) > (RANK[r.status ?? ""] ?? 0)) next.status = cur.status;
    list = list.slice(); list[i] = next;
  }
  return [...list].sort((a, b) => a.sent_at.localeCompare(b.sent_at));
}
