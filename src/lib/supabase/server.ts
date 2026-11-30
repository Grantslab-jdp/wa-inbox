import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";

export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try { list.forEach(({ name, value, options }) => store.set(name, value, options)); } catch { /* read-only in RSC */ }
        },
      },
    },
  );
}

// Returns the signed-in member's email, or null if not signed in or not on the inbox list.
// Cached per request, so a page and its helpers check only once.
export const currentMember = cache(async (): Promise<string | null> => {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getClaims();
  const email = data?.claims?.email as string | undefined;
  if (!email) return null;
  const { data: ok } = await sb.rpc("wa_is_member");
  return ok ? email : null;
});
