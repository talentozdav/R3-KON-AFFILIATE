create table if not exists public.resend_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null,
  email_id text,
  sender text,
  recipients text[] not null default '{}',
  subject text,
  payload jsonb not null default '{}'::jsonb,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processing', 'processed', 'failed')),
  received_text text,
  received_html text,
  received_headers jsonb,
  attachments jsonb not null default '[]'::jsonb,
  last_error text,
  occurred_at timestamptz,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_resend_webhook_events_type_created
  on public.resend_webhook_events (event_type, created_at desc);
create index if not exists idx_resend_webhook_events_email_id
  on public.resend_webhook_events (email_id)
  where email_id is not null;
create index if not exists idx_resend_webhook_events_status_created
  on public.resend_webhook_events (processing_status, created_at desc);

alter table public.resend_webhook_events enable row level security;
revoke all on table public.resend_webhook_events from anon, authenticated;
grant all on table public.resend_webhook_events to service_role;

comment on table public.resend_webhook_events is
  'Private Resend delivery and inbound email webhook event ledger. Service-role access only.';
