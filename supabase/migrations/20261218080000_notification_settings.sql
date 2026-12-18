-- =============================================================================
-- Shepherd: notification settings (Settings > Notifications)
--
-- Members choose which pushes reach their phone:
--   * Prayer pings       -> profiles.is_available_to_pray (the same switch as the
--                           Prayer Room's "Available to Pray"; off = not in the pool)
--   * Request updates    -> profiles.notify_request_updates (new): "covered",
--                           "someone prayed" and "no one was free" pushes
--   * Moderation alerts  -> profiles.notify_moderation (new): new-report and
--                           12h / 20h reminders, moderators only
--
-- claim_push_batch() drops queued pushes the member has turned off (error
-- 'muted'), so the `send-push` Edge Function never sends them and no redeploy
-- is needed. It also mutes ping pushes for anyone with notify_pings off
-- (the pool already skips them; this is a belt-and-braces check).
-- In-app cards (member notices, the Prayer Room list) are not affected.
--
-- Apply after 20261218070000_wall_live.sql.
-- =============================================================================

alter table public.profiles
  add column notify_request_updates boolean not null default true,
  add column notify_moderation      boolean not null default true;

grant update (notify_request_updates, notify_moderation) on public.profiles to authenticated;

-- Same as 20261218070000_wall_live.sql, plus the 'muted' drop reason.
create or replace function public.claim_push_batch(p_limit int default 100)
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
                  when exists (
                         select 1 from public.profiles m
                         where m.id = x.user_id
                           and (   (x.kind = 'ping' and not m.notify_pings)
                                or (x.kind in ('covered', 'prayed', 'unanswered') and not m.notify_request_updates)
                                or (x.kind = 'moderation' and not m.notify_moderation))) then 'muted'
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
