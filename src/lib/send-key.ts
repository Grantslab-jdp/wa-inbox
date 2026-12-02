import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Reserve an idempotency key before sending to WhatsApp.
 * - "reserved": this request owns the key and should send (release it with releaseKey if the send fails).
 * - "taken": another request with the same key got there first (a retry racing the original).
 * A reservation older than 2 minutes with nothing sent is treated as abandoned and taken over.
 * If the table isn't there yet (migration not applied), sending goes ahead as before.
 */
export async function reserveKey(db: SupabaseClient, key: string): Promise<"reserved" | "taken"> {
  const { error } = await db.from("wa_send_keys").insert({ key });
  if (!error) return "reserved";
  const missing = error.code === "42P01" || error.code === "PGRST205" || (/wa_send_keys/.test(error.message) && /does not exist|schema cache/.test(error.message));
  if (missing) return "reserved";
  if (error.code !== "23505") throw error;
  const { data } = await db.from("wa_send_keys").update({ created_at: new Date().toISOString() })
    .eq("key", key).lt("created_at", new Date(Date.now() - 120_000).toISOString()).select("key");
  return data?.length ? "reserved" : "taken";
}

export async function releaseKey(db: SupabaseClient, key: string) {
  await db.from("wa_send_keys").delete().eq("key", key);
}

/** Wait briefly for the request that holds the key to record its message. */
export async function waitForRow<T>(find: () => Promise<T | null>, ms = 8000): Promise<T | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const row = await find();
    if (row) return row;
    await new Promise((r) => setTimeout(r, 700));
  }
  return null;
}
