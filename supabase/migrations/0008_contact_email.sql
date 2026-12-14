-- Email address a customer shares in the chat, so we can follow up after WhatsApp's 24-hour window closes.
-- email_nudge_at: when we last sent the automatic "pop us your email" message (once per window).
alter table public.wa_conversations
  add column if not exists email text,
  add column if not exists email_at timestamptz,
  add column if not exists email_nudge_at timestamptz;

-- Cheap lookup for the nudge sweep: chats with no email yet, by when their window closes.
create index if not exists wa_conversations_nudge_idx
  on public.wa_conversations (last_inbound_at)
  where email is null;
