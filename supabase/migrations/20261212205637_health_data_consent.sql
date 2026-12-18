-- =============================================================================
-- Shepherd: separate consent for consumer health data (Refuge, formerly "the Sword")
--
-- What a member tells Refuge (anxiety, grief, a diagnosis, a crisis) can be
-- "consumer health data" under Washington's My Health My Data Act and Nevada
-- SB 370. Both require consent that is separate from the terms of service,
-- and both let the member withdraw it. This migration keeps an append-only
-- record of each consent and withdrawal, and gives the Refuge Edge Function one
-- check to call before it collects anything.
--
-- GUESS: withdrawing stops new Refuge use only. Past Refuge history is removed
-- through account deletion (or a later "delete my Refuge history" action),
-- not automatically on withdrawal.
-- =============================================================================

-- Bump this when the consent wording changes materially; members then see the
-- consent screen again before their next Refuge use.
alter table public.app_settings
  add column health_consent_version int not null default 1;

create table public.health_data_consents (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  consent_version int  not null check (consent_version >= 1),
  granted_at      timestamptz not null default now(),
  withdrawn_at    timestamptz,
  check (withdrawn_at is null or withdrawn_at >= granted_at)
);
-- At most one active consent per member.
create unique index health_data_consents_active_idx
  on public.health_data_consents (user_id) where withdrawn_at is null;

alter table public.health_data_consents enable row level security;
revoke all on public.health_data_consents from anon, authenticated;

-- Members read their own history; all writes go through the two functions
-- below so the record can't be backdated or edited.
grant select on public.health_data_consents to authenticated;
create policy health_consents_own_read on public.health_data_consents
  for select to authenticated using (user_id = auth.uid());

-- Give (or renew) consent at the current version. Returns the consent row.
create function public.grant_health_consent()
returns public.health_data_consents
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v   int  := (public.settings()).health_consent_version;
  row public.health_data_consents;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into row from public.health_data_consents
   where user_id = uid and withdrawn_at is null;
  if found and row.consent_version >= v then
    return row;                       -- already consented to the current wording
  end if;
  if found then                       -- older wording: close it, then record the new one
    update public.health_data_consents set withdrawn_at = now() where id = row.id;
  end if;
  insert into public.health_data_consents (user_id, consent_version)
  values (uid, v) returning * into row;
  return row;
end $$;

-- Withdraw consent. Safe to call when there is nothing to withdraw.
create function public.withdraw_health_consent()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  update public.health_data_consents set withdrawn_at = now()
   where user_id = auth.uid() and withdrawn_at is null;
end $$;

-- True when the member has an active consent at the current version.
-- The `refuge` Edge Function must call this (for the requester) before it
-- stores audio, transcribes, or sends anything to the model.
create function public.has_health_consent(p_user_id uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.health_data_consents c
     where c.user_id = p_user_id and c.withdrawn_at is null
       and c.consent_version >= (public.settings()).health_consent_version)
  -- A member may only ask about themselves; the service role may ask about anyone.
  and (p_user_id = auth.uid() or auth.uid() is null)
$$;

revoke execute on function public.grant_health_consent(),
                           public.withdraw_health_consent(),
                           public.has_health_consent(uuid)
  from public, anon;
grant execute on function public.grant_health_consent(),
                          public.withdraw_health_consent(),
                          public.has_health_consent(uuid)
  to authenticated;
grant execute on function public.has_health_consent(uuid) to service_role;
