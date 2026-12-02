-- Repair production affiliate activation counters used by server/supabase.ts.
-- Additive and safe for existing affiliate records.
alter table public.affiliates
  add column if not exists total_clicks integer not null default 0,
  add column if not exists unique_visitors integer not null default 0;

notify pgrst, 'reload schema';
