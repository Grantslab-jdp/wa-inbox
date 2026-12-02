import { NextRequest, NextResponse } from "next/server";
import { currentMember } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { graph } from "@/lib/whatsapp/graph";
import { windowOpen } from "@/lib/window";
import { resolveDrafts } from "@/lib/agent/draft";
import { MSG_COLS } from "@/lib/messages";
import { reserveKey, releaseKey, waitForRow } from "@/lib/send-key";

export const runtime = "nodejs";

type Body = { conversationId: string; clientId?: string } & (
  | { text: string; draftId?: string }
  | { template: { name: string; language: string; params: string[]; preview: string } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const email = await currentMember();
  if (!email) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = (await req.json()) as Body;
  const db = supabaseAdmin();
  const { data: conv } = await db.from("wa_conversations")
    .select("id, phone_number_id, wa_id, last_inbound_at").eq("id", body.conversationId).single();
  if (!conv) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

  // Idempotency: the browser tags each message with an id. If that message was already sent (a retry
  // after a dropped connection, or a double tap that got through), return it instead of sending again.
  const clientId = body.clientId && UUID.test(body.clientId) ? body.clientId : null;
  const findSent = async () => {
    const { data } = await db.from("wa_messages").select(MSG_COLS)
      .eq("conversation_id", conv.id).eq("raw->>client_id", clientId!).maybeSingle();
    return data;
  };
  if (clientId) {
    const already = await findSent();
    if (already) return NextResponse.json({ ok: true, duplicate: true, wamid: already.wamid, message: already });
  }

  let payload: Record<string, unknown>;
  let type: string;
  let preview: string;
  if ("text" in body) {
    const text = body.text.trim();
    if (!text) return NextResponse.json({ error: "Empty message" }, { status: 400 });
    // Enforced here as well as in the UI: free text only inside the 24-hour window.
    if (!windowOpen(conv.last_inbound_at)) {
      return NextResponse.json({ error: "The 24-hour window is closed. Send an approved template instead." }, { status: 409 });
    }
    payload = { type: "text", text: { body: text, preview_url: true } };
    type = "text";
    preview = text;
  } else {
    const t = body.template;
    payload = {
      type: "template",
      template: {
        name: t.name,
        language: { code: t.language },
        components: t.params.length
          ? [{ type: "body", parameters: t.params.map((p) => ({ type: "text", text: p })) }]
          : [],
      },
    };
    type = "template";
    preview = t.preview;
  }

  // Claim the key atomically before calling WhatsApp, so a retry racing the original can't send twice.
  const key = clientId ? `send:${clientId}` : null;
  if (key && (await reserveKey(db, key)) === "taken") {
    const row = await waitForRow(findSent);
    if (row) return NextResponse.json({ ok: true, duplicate: true, wamid: row.wamid, message: row });
    return NextResponse.json({ error: "Still sending from an earlier try. It will show here once WhatsApp confirms.", inProgress: true }, { status: 409 });
  }

  let sent = false;
  try {
    const res = await graph<{ messages: { id: string }[] }>(`${conv.phone_number_id}/messages`, {
      method: "POST",
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: conv.wa_id, ...payload },
    });
    const wamid = res.messages[0].id;
    sent = true;
    const { data: id, error } = await db.rpc("wa_record_outbound", {
      p_conversation_id: conv.id, p_wamid: wamid, p_type: type, p_body: preview, p_sent_by_email: email,
      p_raw: clientId ? { ...payload, client_id: clientId } : payload,
    });
    if (error) throw error;
    // Whoever answers an unassigned chat first becomes its handler.
    await db.from("wa_conversations").update({ assigned_to: email }).eq("id", conv.id).is("assigned_to", null);
    // Return the saved row so the browser can swap its "sending" bubble for it without waiting on realtime.
    const [{ data: message }] = await Promise.all([
      db.from("wa_messages").select(MSG_COLS).eq("id", id).single(),
      resolveDrafts(db, conv.id, email, "draftId" in body ? body.draftId : null),
    ]);
    return NextResponse.json({ ok: true, wamid, message });
  } catch (e) {
    // WhatsApp didn't take it: free the key so Retry can try again. If it did, keep the key so a retry can't resend.
    if (key && !sent) await releaseKey(db, key);
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
