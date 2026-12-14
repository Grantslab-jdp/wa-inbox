export type WaNumber = { phone_number_id: string; label: string | null; display_phone_number: string | null; waba_id: string | null; agent_config?: { house_rules?: string; auto_draft?: boolean; email_nudge?: boolean } };

export type Conversation = {
  id: string;
  phone_number_id: string;
  wa_id: string;
  contact_name: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_inbound_at: string | null;
  unread_count: number;
  handled_by: "human" | "agent";
  handover_requested: boolean;
  notes: string | null;
  labels: string[];
  assigned_to: string | null;
  source?: AdSource | null;
  /** Email address the customer shared in the chat (or a team member typed in). */
  email?: string | null;
  email_at?: string | null;
  email_nudge_at?: string | null;
  source_at?: string | null;
};

// Meta's referral object: set when the chat started from a click-to-WhatsApp ad or post.
export type AdSource = {
  source_type?: string; source_id?: string; source_url?: string; headline?: string; body?: string;
  media_type?: string; image_url?: string; video_url?: string; thumbnail_url?: string;
};

export type Member = { email: string; display_name: string | null };

export type Message = {
  id: string;
  conversation_id: string;
  wamid: string | null;
  direction: "in" | "out";
  type: string;
  body: string | null;
  media_mime: string | null;
  media_filename: string | null;
  media_path: string | null;
  status: string | null;
  error: unknown;
  sent_by_email: string | null;
  sent_at: string;
  /** Id the browser gave an outgoing message before sending; matches the optimistic bubble to the saved row. */
  client_id?: string | null;
  /** Only on optimistic bubbles that haven't been saved yet. */
  local?: "sending" | "failed";
  local_error?: string;
};

export type Draft = {
  id: string;
  conversation_id: string;
  for_message_id: string | null;
  status: "pending" | "sent" | "dismissed" | "superseded" | "error";
  body: string | null;
  needs_human: boolean;
  reason: string | null;
  error: string | null;
  created_at: string;
};
