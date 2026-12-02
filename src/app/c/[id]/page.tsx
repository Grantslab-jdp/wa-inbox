import { notFound } from "next/navigation";
import { supabaseServer, currentMember } from "@/lib/supabase/server";
import NotMember from "@/components/NotMember";
import Thread from "@/components/Thread";
import { MSG_COLS } from "@/lib/messages";
import type { Conversation, Draft, Member, Message, WaNumber } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const email = await currentMember();
  if (!email) return <NotMember />;
  const sb = await supabaseServer();
  // Everything in one round trip (the numbers table is tiny, so fetch it whole rather than wait for the chat row).
  const [{ data: conv }, { data: numbers }, { data: messages }, { data: members }, { data: draft }] = await Promise.all([
    sb.from("wa_conversations").select("*").eq("id", id).maybeSingle(),
    sb.from("wa_numbers").select("phone_number_id, label, display_phone_number, waba_id"),
    sb.from("wa_messages").select(MSG_COLS).eq("conversation_id", id).order("sent_at", { ascending: false }).limit(300),
    sb.from("wa_members").select("email, display_name").order("display_name"),
    sb.from("wa_drafts").select("*").eq("conversation_id", id).in("status", ["pending", "error"])
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!conv) notFound();
  const number = (numbers ?? []).find((n) => n.phone_number_id === conv.phone_number_id) ?? null;
  return (
    <Thread
      conversation={conv as Conversation}
      number={number as WaNumber}
      initial={((messages ?? []) as Message[]).reverse()}
      me={email}
      members={(members ?? []) as Member[]}
      initialDraft={(draft as Draft) ?? null}
    />
  );
}
