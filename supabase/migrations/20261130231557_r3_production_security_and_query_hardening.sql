-- R3 Contingencies production hardening.
-- The Express API is the only application data-access layer. It uses the
-- server-side Supabase service credential; the browser calls /api/* endpoints.
-- Keep RLS enabled and remove direct client write privileges so public forms
-- cannot bypass server validation, rate controls, audit logging or email flow.

begin;

-- Public registration and all privileged mutations are performed by the API.
-- The service_role retains its existing grants and bypass-RLS capability.
revoke insert, update, delete, truncate, references, trigger
  on table
    public.profiles,
    public.affiliate_applications,
    public.affiliates,
    public.referral_clicks,
    public.referral_leads,
    public.conversions,
    public.commission_rules,
    public.commissions,
    public.payouts,
    public.audit_logs,
    public.client_profiles,
    public.client_registrations,
    public.client_inquiries,
    public.client_notes,
    public.client_followups
  from anon, authenticated;

-- Ensure registration email uniqueness even when callers vary letter case.
-- The table is currently empty; the application already normalizes emails.
create unique index if not exists uq_client_registrations_email_ci
  on public.client_registrations (lower(email));

-- Query paths used by CRM follow-up and registration screens.
create index if not exists idx_client_inquiries_registration_id
  on public.client_inquiries (registration_id)
  where registration_id is not null;

create index if not exists idx_client_followups_client_due
  on public.client_followups (client_id, due_date)
  where client_id is not null;

create index if not exists idx_client_followups_registration_due
  on public.client_followups (registration_id, due_date)
  where registration_id is not null;

create index if not exists idx_referral_clicks_affiliate_clicked
  on public.referral_clicks (affiliate_id, clicked_at desc);

commit;
