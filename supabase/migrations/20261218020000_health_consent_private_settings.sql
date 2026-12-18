-- =============================================================================
-- Re-point the health-data consent functions at private.settings().
-- 20261218010000_private_helpers.sql drops public.settings(); the consent
-- functions from 20261212205637 still called it, and Postgres doesn't track
-- that dependency, so they would fail at runtime. Bodies are otherwise
-- unchanged; CREATE OR REPLACE keeps their grants.
-- Apply right after 20261218010000_private_helpers.sql.
-- =============================================================================

create or replace function public.grant_health_consent()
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

create or replace function public.has_health_consent(p_user_id uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.health_data_consents c
     where c.user_id = p_user_id and c.withdrawn_at is null
       and c.consent_version >= (private.settings()).health_consent_version)
  -- A member may only ask about themselves; the service role may ask about anyone.
  and (p_user_id = auth.uid() or auth.uid() is null)
$$;
