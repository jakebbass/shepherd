-- Refuge now asks for two permissions on two screens: to collect health data, and, separately, to share it
-- with the AI services (src/lib/legal.ts, healthConsent version 3). Washington and Nevada want sharing agreed
-- to separately, and Apple guideline 5.1.2(i) wants the app itself to ask before data goes to outside AI.
--
-- Replaces 20261231000000_health_consent_v2.sql. On the live project run only this one: it works with or
-- without v2, and everyone is asked again once instead of twice.
--
-- Run it once the app build with both screens is available to members: older builds can't turn Refuge on
-- afterwards until they are updated.
begin;

alter table public.health_data_consents add column sharing_granted_at timestamptz;

drop function if exists public.grant_health_consent();
drop function if exists public.grant_health_consent(int);

-- p_version: the wording the app showed. p_sharing: the member also agreed on the sharing screen.
create function public.grant_health_consent(p_version int default 1, p_sharing boolean default false)
returns public.health_data_consents
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v   int  := (private.settings()).health_consent_version;
  row public.health_data_consents;
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_version is null or p_version < v or p_sharing is not true then
    raise exception 'update_app';     -- this build showed older wording or didn't ask about sharing
  end if;
  select * into row from public.health_data_consents
   where user_id = uid and withdrawn_at is null;
  if found and row.consent_version >= v and row.sharing_granted_at is not null then
    return row;                       -- already agreed to both, in the current wording
  end if;
  if found then                       -- older wording: close it, then record the new one
    update public.health_data_consents set withdrawn_at = now() where id = row.id;
  end if;
  insert into public.health_data_consents (user_id, consent_version, sharing_granted_at)
  values (uid, v, now()) returning * into row;
  return row;
end $$;
revoke execute on function public.grant_health_consent(int, boolean) from public, anon;
grant execute on function public.grant_health_consent(int, boolean) to authenticated;

-- Refuge may only run with both permissions.
create or replace function public.has_health_consent(p_user_id uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.health_data_consents c
     where c.user_id = p_user_id and c.withdrawn_at is null
       and c.sharing_granted_at is not null
       and c.consent_version >= (private.settings()).health_consent_version)
  -- A member may only ask about themselves; the service role may ask about anyone.
  and (p_user_id = auth.uid() or auth.uid() is null)
$$;

update public.app_settings set health_consent_version = 3 where health_consent_version < 3;

commit;

notify pgrst, 'reload schema';
