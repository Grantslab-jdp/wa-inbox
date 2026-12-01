-- Where a chat came from: Meta sends a "referral" object on the first message of a
-- click-to-WhatsApp ad chat (ad id, headline, body, media). Keep the latest one on the conversation.
alter table public.wa_conversations
  add column if not exists source jsonb,
  add column if not exists source_at timestamptz;

-- Backfill from messages already stored (raw holds the full Cloud API message).
update public.wa_conversations c
set source = s.referral, source_at = s.sent_at
from (
  select distinct on (conversation_id) conversation_id, raw->'referral' as referral, sent_at
  from public.wa_messages
  where direction = 'in' and raw ? 'referral'
  order by conversation_id, sent_at desc
) s
where s.conversation_id = c.id;
