-- =============================================================================
-- Push notifications for prayer pings.
--
-- The ping engine itself (dispatch_ping_batch, accept_ping, rollover_pings...)
-- is in the V1 schema. This migration makes it reach people's phones:
--
--   1. Triggers write one row per notification into private.push_outbox:
--        ping        -> the intercessor, when a ping is created (every batch,
--                       including rollovers)
--        covered     -> the requester, when enough intercessors committed
--        prayed      -> the requester, each time an intercessor taps "I Have Prayed"
--        unanswered  -> the requester, when every batch ran out (GUESS: kinder
--                       than silence)
--   2. Right after the transaction commits, pg_net calls the `send-push` Edge
--      Function, which claims the rows with claim_push_batch(), sends them
--      through the Expo push service and reports back with finish_push().
--   3. A pg_cron job every 20 seconds calls the function again if anything is
--      still waiting (pg_net hiccup, function cold start failure, Expo outage).
--
-- The function's URL and a shared secret come from Vault (`push_function_url`,
-- `push_kick_secret`). The database sends the secret in the `x-push-secret`
-- header and the function refuses any call without it, so strangers can't
-- run up function usage. Until both secrets exist, rows simply wait.
--
-- Push text never contains the request itself: lock screens are visible to
-- anyone nearby. The summary is shown only inside the app.
-- =============================================================================

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;

create table private.push_outbox (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('ping', 'covered', 'prayed', 'unanswered')),
  ping_id     uuid references public.pings (id) on delete cascade,
  request_id  uuid references public.prayer_requests (id) on delete cascade,
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,           -- lease: another claim may retry after 1 minute
  attempts    int not null default 0,
  sent_at     timestamptz,           -- also set when the row is dropped (see error)
  error       text,
  check ((kind = 'ping') = (ping_id is not null))
);
create index push_outbox_pending_idx on private.push_outbox (id) where sent_at is null;
revoke all on private.push_outbox from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Kick the Edge Function (async; pg_net sends after commit)
-- -----------------------------------------------------------------------------
create function private.kick_push() returns void
language plpgsql security definer set search_path = '' as $$
declare url text; secret text;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    return;                                            -- local tests / not configured yet
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into url using 'push_function_url';
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into secret using 'push_kick_secret';
  if url is null or secret is null then return; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    using url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret);
end $$;
revoke all on function private.kick_push() from public, anon, authenticated;

-- Statement-level, so a batch of 5 pings makes one HTTP call, not 5.
create function private.after_push_outbox_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.kick_push();
  return null;
end $$;
create trigger push_outbox_kick after insert on private.push_outbox
  for each statement execute function private.after_push_outbox_insert();

-- Backup for pushes the first kick didn't deliver.
create function private.retry_pending_push() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.push_outbox where created_at < now() - interval '7 days';
  if exists (select 1 from private.push_outbox
             where sent_at is null and created_at < now() - interval '15 seconds') then
    perform private.kick_push();
  end if;
end $$;
revoke all on function private.retry_pending_push() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- What goes into the outbox
-- -----------------------------------------------------------------------------
create function private.after_ping_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.push_outbox (user_id, kind, ping_id, request_id)
  select n.intercessor_id, 'ping', n.id, n.request_id from new_pings n;
  return null;
end $$;
-- Statement-level with a transition table: a batch is one outbox insert, so one kick.
create trigger pings_push after insert on public.pings
  referencing new table as new_pings
  for each statement execute function private.after_ping_insert();

create function private.after_request_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and old.status = 'pinging' then
    if new.status = 'covered' then
      insert into private.push_outbox (user_id, kind, request_id) values (new.requester_id, 'covered', new.id);
    elsif new.status = 'unanswered' then
      insert into private.push_outbox (user_id, kind, request_id) values (new.requester_id, 'unanswered', new.id);
    end if;
  end if;
  if new.prayed_count > old.prayed_count then
    insert into private.push_outbox (user_id, kind, request_id) values (new.requester_id, 'prayed', new.id);
  end if;
  return null;
end $$;
create trigger prayer_requests_push after update of status, prayed_count on public.prayer_requests
  for each row execute function private.after_request_update();

-- -----------------------------------------------------------------------------
-- Edge Function API (service role only)
-- -----------------------------------------------------------------------------

-- Claims up to p_limit waiting notifications and returns one row per device.
-- Drops what is no longer worth sending: ping pushes whose ping was answered,
-- closed or is about to expire, anything older than 30 minutes, anything
-- tried 3 times, and members with no device.
create function public.claim_push_batch(p_limit int default 100)
returns table (
  outbox_id bigint, kind text, expo_token text, ping_id uuid, request_id uuid,
  ping_expires_at timestamptz, accepted_count int, prayed_count int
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
         p.expires_at, r.accepted_count, r.prayed_count
  from u
  join public.push_tokens t on t.user_id = u.user_id
  left join public.pings p on p.id = u.ping_id
  left join public.prayer_requests r on r.id = u.request_id
  order by u.id;
end $$;

-- Marks claimed rows as sent, or records why they failed (they are retried
-- after the 1-minute lease, up to 3 attempts). Deletes device tokens Expo
-- says are no longer registered.
create function public.finish_push(
  p_sent bigint[], p_failed bigint[] default '{}', p_error text default null, p_dead_tokens text[] default '{}'
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.push_outbox set sent_at = now(), error = null where id = any (p_sent);
  update private.push_outbox set error = left(p_error, 500)
   where id = any (p_failed) and not (id = any (p_sent));
  delete from public.push_tokens where expo_token = any (p_dead_tokens);
end $$;

revoke all on function public.claim_push_batch(int) from public, anon, authenticated;
revoke all on function public.finish_push(bigint[], bigint[], text, text[]) from public, anon, authenticated;
grant execute on function public.claim_push_batch(int), public.finish_push(bigint[], bigint[], text, text[])
  to service_role;

-- -----------------------------------------------------------------------------
-- Schedule the retry job (skipped where pg_cron isn't present)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('retry-push', '20 seconds', 'select private.retry_pending_push()');
  end if;
end $$;
