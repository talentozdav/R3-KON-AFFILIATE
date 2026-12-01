-- R3 production schema alignment for registry timestamps and KYC.
-- Additive only: no existing rows or columns are dropped or rewritten.

begin;

-- KYC verification master record. Sensitive identifiers are encrypted in the
-- application before storage; raw SSNs / government ID numbers are never stored.
create table if not exists public.client_identity_verifications (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.client_registrations(id) on delete restrict,
  user_id uuid null references auth.users(id) on delete set null,
  verification_status text not null default 'not_started'
    check (verification_status in ('not_started','action_required','submitted','under_review','approved','rejected')),
  legal_full_name text,
  verified_email text not null,
  country text not null,
  address_line1 text,
  address_line2 text,
  city text,
  state_province text,
  postal_code text,
  government_id_type text,
  government_id_last4 text,
  ssn_provided boolean not null default false,
  ssn_last4 text,
  ssn_encrypted text,
  ssn_hmac text,
  liveness_method text,
  liveness_verified boolean not null default false,
  liveness_challenge_note text,
  consent_accepted boolean not null default false,
  consent_version text,
  consent_timestamp timestamptz,
  retention_expires_at timestamptz,
  kyc_invitation_sent_at timestamptz,
  kyc_invitation_expires_at timestamptz,
  action_required_message text,
  rejection_reason text,
  internal_compliance_notes text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid null,
  reviewed_by_email text,
  reviewed_by_role text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.client_kyc_documents (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references public.client_identity_verifications(id) on delete cascade,
  registration_id uuid not null references public.client_registrations(id) on delete restrict,
  user_id uuid null references auth.users(id) on delete set null,
  document_type text not null check (document_type in ('gov_id_front','gov_id_back','passport','national_id','selfie','liveness_capture','supplemental')),
  storage_bucket text not null default 'r3-client-kyc-documents',
  storage_path text not null unique,
  original_filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  sha256_checksum text,
  upload_status text not null default 'pending' check (upload_status in ('pending','uploaded','superseded','deleted')),
  uploaded_at timestamptz not null default now()
);

create table if not exists public.client_kyc_review_history (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references public.client_identity_verifications(id) on delete cascade,
  previous_status text,
  new_status text not null,
  action text not null,
  actor_id uuid null,
  actor_email text not null,
  actor_role text not null,
  client_message text,
  internal_notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_client_identity_verifications_status_updated
  on public.client_identity_verifications (verification_status, updated_at desc);
create index if not exists idx_client_kyc_documents_verification_uploaded
  on public.client_kyc_documents (verification_id, uploaded_at desc);
create index if not exists idx_client_kyc_history_verification_created
  on public.client_kyc_review_history (verification_id, created_at desc);

-- The KYC bucket must be private. Access is mediated by the authenticated API
-- and short-lived signed upload/view URLs, never by public bucket access.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'r3-client-kyc-documents',
  'r3-client-kyc-documents',
  false,
  10485760,
  array['image/jpeg','image/png','image/webp','application/pdf']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = excluded.allowed_mime_types;

alter table public.client_identity_verifications enable row level security;
alter table public.client_kyc_documents enable row level security;
alter table public.client_kyc_review_history enable row level security;

revoke all on table public.client_identity_verifications, public.client_kyc_documents, public.client_kyc_review_history from anon, authenticated;
grant all on table public.client_identity_verifications, public.client_kyc_documents, public.client_kyc_review_history to service_role;

commit;
