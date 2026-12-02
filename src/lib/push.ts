import "server-only";
import * as webpushNs from "web-push";

// web-push is CommonJS; depending on bundling the API is on the namespace or on .default.
const webpush = ((webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs) as typeof webpushNs;
import type { SupabaseClient } from "@supabase/supabase-js";

type Vapid = { publicKey: string; privateKey: string };

// The VAPID key pair is generated once and kept server-side in wa_config (service role only),
// so there is no extra secret to copy into Vercel.
let cached: Vapid | null = null; // kept for the life of the function instance: one less query per push

export async function getVapid(db: SupabaseClient): Promise<Vapid> {
  if (cached) return cached;
  const keys = await loadVapid(db);
  cached = keys;
  return keys;
}

async function loadVapid(db: SupabaseClient): Promise<Vapid> {
  const { data } = await db.from("wa_config").select("value").eq("key", "vapid").maybeSingle();
  if (data?.value) return data.value as Vapid;
  const keys = webpush.generateVAPIDKeys();
  const { error } = await db.from("wa_config").insert({ key: "vapid", value: keys });
  if (error) {
    // Another request created it first; use that one.
    const again = await db.from("wa_config").select("value").eq("key", "vapid").maybeSingle();
    if (!again.data) throw new Error(`Could not store push keys: ${error.message}`);
    return again.data.value as Vapid;
  }
  return keys;
}

type Sub = { endpoint: string; subscription: unknown };
type Payload = { title: string; body: string; url: string; tag?: string };

/** Send to the given subscriptions; drops ones the push service says are gone. Returns how many were accepted. */
export async function pushTo(db: SupabaseClient, subs: Sub[], payload: Payload) {
  if (!subs.length) return 0;
  const vapid = await getVapid(db);
  webpush.setVapidDetails("mailto:sales@moissanite.co.za", vapid.publicKey, vapid.privateKey);
  const results = await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(s.subscription as webpushNs.PushSubscription, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
      return true;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      console.error("push failed", code, s.endpoint.slice(0, 60), (e as Error).message);
      if (code === 404 || code === 410) await db.from("wa_push_subscriptions").delete().eq("endpoint", s.endpoint);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

export async function pushToAll(db: SupabaseClient, payload: Payload) {
  const { data: subs } = await db.from("wa_push_subscriptions").select("endpoint, subscription");
  return pushTo(db, subs ?? [], payload);
}
