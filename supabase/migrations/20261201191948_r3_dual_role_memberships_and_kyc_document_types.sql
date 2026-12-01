-- R3 client + affiliate multi-role memberships and expanded KYC document categories.
-- Additive only: existing accounts, applications, documents and storage objects are preserved.

create table if not exists public.account_role_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('client', 'affiliate')),
  client_registration_id uuid references public.client_registrations(id) on delete set null,
  affiliate_application_id uuid references public.affiliate_applications(id) on delete set null,
  status text not null default 'active' check (status in ('pending', 'active', 'suspended', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_role_memberships_user_role_key unique (user_id, role),
  constraint account_role_memberships_source_check check (
    (role = 'client' and client_registration_id is not null and affiliate_application_id is null)
    or
    (role = 'affiliate' and affiliate_application_id is not null and client_registration_id is null)
  )
);

create index if not exists account_role_memberships_user_status_idx
  on public.account_role_memberships(user_id, status);

alter table public.account_role_memberships enable row level security;
revoke all on public.account_role_memberships from anon, authenticated;
grant all on public.account_role_memberships to service_role;

alter table public.client_kyc_documents
  drop constraint if exists client_kyc_documents_document_type_check;

alter table public.client_kyc_documents
  add constraint client_kyc_documents_document_type_check
  check (document_type = any (array[
    'gov_id_front',
    'gov_id_back',
    'passport',
    'national_id',
    'drivers_license_front',
    'drivers_license_back',
    'proof_of_address',
    'ssn_document',
    'selfie',
    'liveness_capture',
    'supplemental'
  ]::text[]));

create index if not exists client_kyc_documents_registration_type_status_idx
  on public.client_kyc_documents(registration_id, document_type, upload_status);
