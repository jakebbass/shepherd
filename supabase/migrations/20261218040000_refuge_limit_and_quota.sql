-- =============================================================================
-- Refuge: 5 uses a day, and a quota the app can show up front.
--
-- Decided by Jake 2026-12-18: 20 Refuge uses a day was a lot; 5 is the limit.
-- The live app_settings row was already set to 5 by hand; this makes new
-- databases match. Apply after 20261218030000_wall_topics.sql.
--
-- my_refuge_quota() lets the app say "3 of 5 left today" and, at the limit,
-- when the next use frees up (the window is a rolling 24 hours, like the Wall).
-- refuge_quota_ok() stays service-role only; the `refuge` Edge Function is
-- what enforces the limit.
-- =============================================================================

alter table public.app_settings alter column refuge_uses_per_day set default 5;
update public.app_settings set refuge_uses_per_day = 5 where refuge_uses_per_day = 20;

create function public.my_refuge_quota()
returns table (uses_left int, daily_limit int, next_use_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with s as (select (private.settings()).refuge_uses_per_day as cap),
  recent as (select created_at from public.prayer_requests
             where requester_id = auth.uid() and created_at > now() - interval '24 hours')
  select greatest((select cap from s) - (select count(*) from recent)::int, 0),
         (select cap from s),
         case when (select count(*) from recent) >= (select cap from s)
              -- the oldest use that has to expire before one frees up
              then (select created_at from recent order by created_at desc
                    offset (select cap from s) - 1 limit 1) + interval '24 hours' end
$$;

revoke execute on function public.my_refuge_quota() from public, anon;
grant execute on function public.my_refuge_quota() to authenticated;
