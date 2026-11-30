import { NextRequest, NextResponse } from "next/server";
import { currentMember } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { pushTo } from "@/lib/push";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const email = await currentMember();
  if (!email) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { quiet, ...sub } = (await req.json()) as { endpoint: string; keys?: unknown; quiet?: boolean };
  if (!sub?.endpoint || !sub.keys) return NextResponse.json({ error: "Bad subscription" }, { status: 400 });
  const db = supabaseAdmin();
  const { data: existing } = await db.from("wa_push_subscriptions").select("endpoint").eq("endpoint", sub.endpoint).maybeSingle();
  const { error } = await db.from("wa_push_subscriptions")
    .upsert({ endpoint: sub.endpoint, email, subscription: sub }, { onConflict: "endpoint" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // A new device gets one notification straight away, so you know it works.
  if (!existing && !quiet) {
    await pushTo(db, [{ endpoint: sub.endpoint, subscription: sub }], { title: "Notifications are on", body: "New WhatsApp messages will show up here.", url: "/", tag: "push-on" });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  if (!(await currentMember())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { endpoint } = (await req.json()) as { endpoint: string };
  await supabaseAdmin().from("wa_push_subscriptions").delete().eq("endpoint", endpoint);
  return NextResponse.json({ ok: true });
}
