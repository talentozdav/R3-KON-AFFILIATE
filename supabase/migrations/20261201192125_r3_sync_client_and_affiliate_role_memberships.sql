-- Backfill current memberships and maintain them as client/affiliate records are activated.
insert into public.account_role_memberships
  (user_id, role, client_registration_id, status)
select cr.user_id, 'client', cr.id, 'active'
from public.client_registrations cr
where cr.user_id is not null
on conflict (user_id, role) do update
set client_registration_id = excluded.client_registration_id,
    status = 'active',
    updated_at = now();

insert into public.account_role_memberships
  (user_id, role, affiliate_application_id, status)
select a.user_id, 'affiliate', aa.id, 'active'
from public.affiliates a
join public.affiliate_applications aa on aa.activated_affiliate_id = a.id
where a.user_id is not null
on conflict (user_id, role) do update
set affiliate_application_id = excluded.affiliate_application_id,
    status = 'active',
    updated_at = now();

create or replace function public.r3_sync_client_role_membership()
returns trigger
language plpgsql
as $$
begin
  if new.user_id is not null then
    insert into public.account_role_memberships
      (user_id, role, client_registration_id, status)
    values (new.user_id, 'client', new.id, 'active')
    on conflict (user_id, role) do update
      set client_registration_id = excluded.client_registration_id,
          status = 'active',
          updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists r3_sync_client_role_membership on public.client_registrations;
create trigger r3_sync_client_role_membership
after insert or update of user_id on public.client_registrations
for each row execute function public.r3_sync_client_role_membership();

create or replace function public.r3_sync_affiliate_role_membership()
returns trigger
language plpgsql
as $$
declare
  affiliate_user_id uuid;
begin
  if new.activated_affiliate_id is not null then
    select user_id into affiliate_user_id
    from public.affiliates
    where id = new.activated_affiliate_id;

    if affiliate_user_id is not null then
      insert into public.account_role_memberships
        (user_id, role, affiliate_application_id, status)
      values (affiliate_user_id, 'affiliate', new.id, 'active')
      on conflict (user_id, role) do update
        set affiliate_application_id = excluded.affiliate_application_id,
            status = 'active',
            updated_at = now();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists r3_sync_affiliate_role_membership on public.affiliate_applications;
create trigger r3_sync_affiliate_role_membership
after insert or update of activated_affiliate_id on public.affiliate_applications
for each row execute function public.r3_sync_affiliate_role_membership();
