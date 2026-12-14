import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { sendDueNudges } from "@/lib/email-nudge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Vercel Cron (vercel.json), every 15 minutes: asks customers whose 24-hour WhatsApp window
 * closes within 3 hours for an email address, once per window. See lib/email-nudge.ts.
 *
 * With CRON_SECRET set in Vercel, Vercel sends it as a bearer token and nothing else gets in.
 * Without it, only Vercel's cron user agent is accepted. The sweep is safe to run at any time
 * (it only sends what is due, once), so a stray call can at most send a due nudge a few minutes early.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const ok = secret
    ? req.headers.get("authorization") === `Bearer ${secret}`
    : (req.headers.get("user-agent") ?? "").startsWith("vercel-cron/");
  if (!ok) return new NextResponse("unauthorised", { status: 401 });

  const results = await sendDueNudges(supabaseAdmin());
  const sent = results.filter((r) => r.sent).length;
  const failed = results.filter((r) => r.error);
  if (failed.length) console.error("email nudge errors", failed);
  return NextResponse.json({ ok: true, sent, failed: failed.length, checked: results.length });
}
