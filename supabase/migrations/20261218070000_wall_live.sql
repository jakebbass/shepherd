-- =============================================================================
-- Shepherd: the Wall goes live (moderator pushes, ban sign-out)
--
-- The Wall's tables and RPCs are in the V1 schema and the topics migration.
-- This adds the two server pieces the moderation spec still needed:
--
--   1. Moderator pushes (spec Flow C step 6 and Flow F): every minute pg_cron
--      calls private.queue_moderation_pushes(), which takes the items that
--      claim_moderation_reminders() says are due (new, 12 hours, 20 hours) and
--      queues ONE push per moderator in private.push_outbox. The existing
--      `send-push` Edge Function delivers it. Push text never includes the post.
--        new  -> "1 new Wall report to review." / "3 new Wall reports to review."
--        12h  -> "A Wall report has waited 12 hours."
--        20h  -> "A Wall report has waited 20 hours. Please review it today."
--      Held posts (pre-post check unsure or self-harm) count as reports here.
--   2. Ban ends every session (spec Flow F step 4): when a profile becomes
--      banned, its refresh sessions and push tokens are deleted, so the app
--      can't renew its sign-in and the phone stops getting pushes. The app
--      shows the "account closed" screen on its next profile load.
--
-- Apply after 20261218060000_refuge_scripture_library.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Moderator pushes
-- -----------------------------------------------------------------------------
alter table private.push_outbox drop constraint push_outbox_kind_check;
alter table private.push_outbox
  add constraint push_outbox_kind_check
    check (kind in ('ping', 'covered', 'prayed', 'unanswered', 'moderation')),
  add column detail text;   -- moderation: 'new:<count>', '12h' or '20h'

-- Same as before, plus `detail`. Return type changes, so drop and recreate.
drop function public.claim_push_batch(int);
create function public.claim_push_batch(p_limit int default 100)
returns table (
  outbox_id bigint, kind text, expo_token text, ping_id uuid, request_id uuid,
  ping_expires_at timestamptz, accepted_count int, prayed_count int, detail text
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update private.push_outbox o
     set sent_at = now(), error = d.reason
    from (
      select x.id,
             case when x.attempts >= 3 then 'gave_up'
                  when x.created_at < now() - interval '30 minutes' then 'stale'
                  when x.kind = 'ping' and not exists (
                         select 1 from public.pings p
                         where p.id = x.ping_id and p.status = 'pinged'
                           and p.expires_at > now() + interval '10 seconds') then 'ping_no_longer_open'
                  when not exists (select 1 from public.push_tokens t where t.user_id = x.user_id) then 'no_device'
             end as reason
      from private.push_outbox x
      where x.sent_at is null
    ) d
   where o.id = d.id and d.reason is not null;

  return query
  with c as (
    select o.id from private.push_outbox o
    where o.sent_at is null and (o.claimed_at is null or o.claimed_at < now() - interval '1 minute')
    order by o.id
    limit greatest(1, least(p_limit, 500))
    for update skip locked
  ), u as (
    update private.push_outbox o set claimed_at = now(), attempts = o.attempts + 1
    from c where o.id = c.id
    returning o.*
  )
  select u.id, u.kind, t.expo_token, u.ping_id, u.request_id,
         p.expires_at, r.accepted_count, r.prayed_count, u.detail
  from u
  join public.push_tokens t on t.user_id = u.user_id
  left join public.pings p on p.id = u.ping_id
  left join public.prayer_requests r on r.id = u.request_id
  order by u.id;
end $$;
revoke all on function public.claim_push_batch(int) from public, anon, authenticated;
grant execute on function public.claim_push_batch(int) to service_role;

create function private.queue_moderation_pushes() returns int
language plpgsql security definer set search_path = '' as $$
declare
  n_new  int;
  has12  boolean;
  has20  boolean;
  queued int := 0;
begin
  -- claim_moderation_reminders() records each (item, stage) once, so an item
  -- is only ever counted once per stage, even if this runs late.
  select count(*) filter (where stage = 'new'),
         coalesce(bool_or(stage = '12h'), false),
         coalesce(bool_or(stage = '20h'), false)
    into n_new, has12, has20
  from public.claim_moderation_reminders();

  if n_new = 0 and not has12 and not has20 then return 0; end if;

  -- One push per moderator per run: the most urgent message wins.
  insert into private.push_outbox (user_id, kind, detail)
  select p.id, 'moderation',
         case when has20 then '20h' when has12 then '12h' else 'new:' || n_new end
  from public.profiles p
  where p.role in ('moderator', 'admin') and p.status = 'active';
  get diagnostics queued = row_count;
  return queued;
end $$;
revoke all on function private.queue_moderation_pushes() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('moderation-reminders', '* * * * *', 'select private.queue_moderation_pushes()');
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. A ban ends every session
-- -----------------------------------------------------------------------------
create function private.after_profile_banned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_tokens where user_id = new.id;
  -- Supabase keeps refresh sessions in auth.sessions (refresh tokens cascade).
  -- Deleting them means the app can't renew its access token, which expires
  -- within the hour. Skipped where auth.sessions doesn't exist (local tests).
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using new.id;
  end if;
  return null;
end $$;
revoke all on function private.after_profile_banned() from public, anon, authenticated;

create trigger profiles_banned after update of status on public.profiles
  for each row when (new.status = 'banned' and old.status is distinct from 'banned')
  execute function private.after_profile_banned();
