import { NextResponse } from "next/server";
import { currentMember } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { pushTo } from "@/lib/push";

export const runtime = "nodejs";

// Sends a test notification to every device of the signed-in person.
export async function POST() {
  const email = await currentMember();
  if (!email) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const db = supabaseAdmin();
  const { data: subs } = await db.from("wa_push_subscriptions").select("endpoint, subscription").eq("email", email);
  if (!subs?.length) return NextResponse.json({ error: "No devices with notifications on for you yet" }, { status: 404 });
  const sent = await pushTo(db, subs, { title: "Test notification", body: "If you can see this, new messages will reach you.", url: "/", tag: "push-test" });
  if (!sent) return NextResponse.json({ error: "The push service refused it. Turn notifications off and on again." }, { status: 502 });
  return NextResponse.json({ ok: true, sent });
}
