-- The Refuge permission screen now names OpenRouter and the cloud hosts the AI services may run on
-- (src/lib/legal.ts, healthConsent). That is a material change, so everyone is asked again before
-- their next Refuge use.
--
-- The app now says which wording it showed. Builds from before this change send nothing, which counts
-- as version 1, so they can't record agreement to words they never displayed.
--
-- Run this once the app build with the new wording is available to members: older builds can't turn
-- Refuge on afterwards until they are updated.
begin;

drop function if exists public.grant_health_consent();

create or replace function public.grant_health_consent(p_version int default 1)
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
  if p_version is null or p_version < v then
    raise exception 'update_app';     -- this build showed older wording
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

revoke execute on function public.grant_health_consent(int) from public, anon;
grant execute on function public.grant_health_consent(int) to authenticated;

update public.app_settings set health_consent_version = 2 where health_consent_version < 2;

commit;

notify pgrst, 'reload schema';
