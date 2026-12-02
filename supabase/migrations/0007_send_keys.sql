-- Idempotency keys for outgoing messages. /api/send and /api/send-media insert the key *before* calling
-- WhatsApp, so a retry that races the original request can't send the same message twice.
create table if not exists public.wa_send_keys (
  key text primary key,
  created_at timestamptz not null default now()
);
alter table public.wa_send_keys enable row level security;
-- service role only (no policies)
