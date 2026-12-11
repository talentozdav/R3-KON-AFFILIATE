-- Affiliate KYC is intentionally separate from client KYC. This preserves the
-- existing client registration foreign keys and gives affiliate dossiers their
-- own auditable application relationship.
create table if not exists public.affiliate_identity_verifications (
  id uuid primary key default gen_random_uuid(),
  affiliate_application_id uuid not null unique references public.affiliate_applications(id) on delete restrict,
  affiliate_id uuid null references public.affiliates(id) on delete set null,
  user_id uuid null,
  verification_status text not null default 'not_started'
    check (verification_status in ('not_started','action_required','submitted','under_review','approved','rejected')),
  legal_full_name text not null,
  verified_email text not null,
  country text not null,
  date_of_birth date null,
  address_line1 text null,
  address_line2 text null,
  city text null,
  state_province text null,
  postal_code text null,
  government_id_type text null,
  government_id_last4 text null,
  consent_accepted boolean not null default false,
  consent_version text null,
  consent_timestamp timestamptz null,
  kyc_invitation_sent_at timestamptz null,
  action_required_message text null,
  rejection_reason text null,
  internal_compliance_notes text null,
  submitted_at timestamptz null,
  reviewed_at timestamptz null,
  reviewed_by uuid null,
  reviewed_by_email text null,
  reviewed_by_role text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists affiliate_identity_verifications_status_idx
  on public.affiliate_identity_verifications(verification_status, created_at desc);
create index if not exists affiliate_identity_verifications_user_idx
  on public.affiliate_identity_verifications(user_id);

create table if not exists public.affiliate_kyc_documents (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references public.affiliate_identity_verifications(id) on delete cascade,
  affiliate_application_id uuid not null references public.affiliate_applications(id) on delete restrict,
  user_id uuid null,
  document_type text not null,
  storage_bucket text not null default 'r3-client-kyc-documents',
  storage_path text not null unique,
  original_filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  sha256_checksum text null,
  upload_status text not null default 'uploaded'
    check (upload_status in ('pending','uploaded','superseded','deleted')),
  uploaded_at timestamptz not null default now()
);
create index if not exists affiliate_kyc_documents_verification_idx
  on public.affiliate_kyc_documents(verification_id, uploaded_at desc);

create table if not exists public.affiliate_kyc_review_history (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references public.affiliate_identity_verifications(id) on delete cascade,
  previous_status text null,
  new_status text not null,
  action text not null,
  actor_id uuid null,
  actor_email text not null,
  actor_role text not null,
  applicant_message text null,
  internal_notes text null,
  created_at timestamptz not null default now()
);
create index if not exists affiliate_kyc_review_history_verification_idx
  on public.affiliate_kyc_review_history(verification_id, created_at desc);

alter table public.affiliate_identity_verifications enable row level security;
alter table public.affiliate_kyc_documents enable row level security;
alter table public.affiliate_kyc_review_history enable row level security;
grant all on public.affiliate_identity_verifications to service_role;
grant all on public.affiliate_kyc_documents to service_role;
grant all on public.affiliate_kyc_review_history to service_role;
