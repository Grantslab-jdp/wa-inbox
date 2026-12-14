import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { graph } from "./whatsapp/graph";
import { WINDOW_MS } from "./window";
import { isSpam, hasOrdered } from "./labels";

// Before WhatsApp's 24-hour reply window closes, ask the customer for an email address so we can
// follow up later (e.g. someone who wants a ring in January). Wording approved by Grant, 14 Dec 2026.
export const EMAIL_NUDGE_TEXT =
  "Just so you know, WhatsApp only lets us reply for 24 hours after your last message. If you'd like us to follow up later, pop us your email address and we'll be in touch.";

// Marks automatic messages in wa_messages.sent_by_email (shown as "Automatic", never a team member).
export const AUTO_SENDER = "auto";

// Send when the window has at most this long left (the customer has been quiet ~21 hours)…
export const NUDGE_LEAD_MS = 3 * 60 * 60 * 1000;
// …and still at least this long, so WhatsApp doesn't refuse it as outside the window.
export const NUDGE_MIN_LEFT_MS = 10 * 60 * 1000;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** The last email address in a message, tidied, or null. */
export function extractEmail(text: string | null | undefined): string | null {
  if (!text) return null;
  const found = text.match(EMAIL_RE);
  if (!found) return null;
  return found[found.length - 1].replace(/^[._%+-]+/, "").replace(/[.]+$/, "").toLowerCase();
}

export type NudgeCandidate = {
  id: string; phone_number_id: string; wa_id: string; labels: string[] | null;
  last_inbound_at: string | null; email: string | null; email_nudge_at: string | null;
};

/** Pure check, so the rules can be tested without a database. */
export function nudgeDue(c: NudgeCandidate, now = Date.now()): boolean {
  if (c.email || !c.last_inbound_at) return false;
  if (isSpam(c.labels) || hasOrdered(c.labels)) return false;
  const lastIn = new Date(c.last_inbound_at).getTime();
  // Once per window: a nudge sent after the customer's latest message covers this window.
  if (c.email_nudge_at && new Date(c.email_nudge_at).getTime() > lastIn) return false;
  const left = lastIn + WINDOW_MS - now;
  return left <= NUDGE_LEAD_MS && left >= NUDGE_MIN_LEFT_MS;
}

/** Find chats whose window is about to close and send each one the email nudge, once. */
export async function sendDueNudges(db: SupabaseClient, now = Date.now()) {
  const from = new Date(now - WINDOW_MS + NUDGE_MIN_LEFT_MS).toISOString();
  const to = new Date(now - WINDOW_MS + NUDGE_LEAD_MS).toISOString();
  const [{ data: convs, error }, { data: numbers }] = await Promise.all([
    db.from("wa_conversations")
      .select("id, phone_number_id, wa_id, labels, last_inbound_at, email, email_nudge_at")
      .is("email", null).gte("last_inbound_at", from).lte("last_inbound_at", to),
    db.from("wa_numbers").select("phone_number_id, agent_config"),
  ]);
  if (error) throw error;
  // Per number, Settings can switch it off (on unless set to false).
  const off = new Set((numbers ?? [])
    .filter((n) => (n.agent_config as { email_nudge?: boolean } | null)?.email_nudge === false)
    .map((n) => n.phone_number_id));

  const results: { id: string; sent?: string; skipped?: string; error?: string }[] = [];
  for (const c of (convs ?? []) as NudgeCandidate[]) {
    if (off.has(c.phone_number_id)) { results.push({ id: c.id, skipped: "off for this number" }); continue; }
    if (!nudgeDue(c, now)) { results.push({ id: c.id, skipped: "not due" }); continue; }

    // Claim it first, so two overlapping runs can't both send.
    const stamp = new Date(now).toISOString();
    const { data: claimed } = await db.from("wa_conversations")
      .update({ email_nudge_at: stamp })
      .eq("id", c.id).is("email", null)
      .or(`email_nudge_at.is.null,email_nudge_at.lt."${new Date(c.last_inbound_at!).toISOString()}"`)
      .select("id");
    if (!claimed?.length) { results.push({ id: c.id, skipped: "already claimed" }); continue; }

    const payload = { type: "text", text: { body: EMAIL_NUDGE_TEXT, preview_url: false } };
    let sent = false;
    try {
      const res = await graph<{ messages: { id: string }[] }>(`${c.phone_number_id}/messages`, {
        method: "POST",
        body: { messaging_product: "whatsapp", recipient_type: "individual", to: c.wa_id, ...payload },
      });
      const wamid = res.messages[0].id;
      sent = true;
      const { error: e2 } = await db.rpc("wa_record_outbound", {
        p_conversation_id: c.id, p_wamid: wamid, p_type: "text", p_body: EMAIL_NUDGE_TEXT,
        p_sent_by_email: AUTO_SENDER, p_raw: { ...payload, auto: "email_nudge" },
      });
      if (e2) throw e2;
      results.push({ id: c.id, sent: wamid });
    } catch (e) {
      // Not sent: release the claim so the next run can try again while the window is still open.
      // Sent but not recorded: keep the claim, so the customer never gets it twice.
      if (!sent) await db.from("wa_conversations").update({ email_nudge_at: c.email_nudge_at }).eq("id", c.id).eq("email_nudge_at", stamp);
      results.push({ id: c.id, error: (e as Error).message });
    }
  }
  return results;
}
