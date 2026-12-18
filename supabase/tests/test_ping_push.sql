-- Behaviour tests for ping push notifications (20261218050000_ping_push.sql).
-- Run on a fresh scratch DB after the stub + all migrations (not after another test file).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u::text, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.as_service() returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', '', false); execute 'set role service_role'; end $$;
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;
create or replace function pg_temp.fails(sql text, expect text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm ilike '%'||expect||'%' then raise notice 'PASS  % (%)', label, sqlerrm; return; end if;
    raise exception 'FAIL  % — wrong error: %', label, sqlerrm;
  end;
  raise exception 'FAIL  % — no error', label;
end $$;

-- Fake pg_net + Vault: record the HTTP calls instead of sending them.
create schema net;
create table net.calls (id serial, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint
language sql as $$ insert into net.calls (url, body, headers) values (url, body, headers) returning id $$;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);

-- u1 requester; u2..u7 available intercessors, each with a phone; u8 available with no phone.
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,8) i;
update profiles set is_available_to_pray = true where id <> '00000000-0000-0000-0000-000000000001';
update profiles set guidelines_version = 1, guidelines_accepted_at = now();
update app_settings set intercessor_requests_per_day = 10;   -- this file sends 4 requests from one member
insert into push_tokens (user_id, expo_token, platform)
select id, 'ExponentPushToken[' || right(id::text, 1) || ']', 'ios' from profiles
where id <> '00000000-0000-0000-0000-000000000008';
insert into push_tokens (user_id, expo_token, platform)
values ('00000000-0000-0000-0000-000000000002', 'ExponentPushToken[2b]', 'android');   -- u2 has two phones

insert into prayer_requests (id, requester_id, input_mode, burden_text, share_summary)
values ('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','text','burden one', 'x'),
       ('aaaaaaaa-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','text','burden two', 'x');

-- ---------------- Not configured yet: rows wait, nothing is called ----------------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000001', 'Facing heavy anxiety tonight');
reset role;
select pg_temp.ok((select count(*) from private.push_outbox where kind = 'ping')
                  = (select count(*) from pings where request_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'one ping push queued per pinged intercessor');
select pg_temp.ok((select count(*) from net.calls) = 0, 'no URL in Vault yet: no HTTP call, rows wait');

-- ---------------- Members can't touch the outbox or the function API ----------------
select pg_temp.as_user('00000000-0000-0000-0000-000000000002');
select pg_temp.fails($$select * from private.push_outbox$$, 'permission denied', 'members cannot read the outbox');
select pg_temp.fails($$select * from claim_push_batch()$$, 'permission denied', 'members cannot claim pushes');
select pg_temp.fails($$select finish_push('{}')$$, 'permission denied', 'members cannot mark pushes sent');
reset role;

-- ---------------- Kick: one HTTP call per statement once configured ----------------
insert into vault.decrypted_secrets values ('push_function_url', 'https://example.supabase.co/functions/v1/send-push');
select private.kick_push();
select pg_temp.ok((select count(*) from net.calls) = 0, 'URL without the shared secret: still no call');
insert into vault.decrypted_secrets values ('push_kick_secret', 's3cret');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000002', 'Second');
reset role;
select pg_temp.ok((select count(*) from pings where request_id = 'aaaaaaaa-0000-0000-0000-000000000002') >= 1
                  and (select count(*) from net.calls) = 1,
  'a whole batch makes a single call to the Edge Function');
select pg_temp.ok((select url from net.calls limit 1) = 'https://example.supabase.co/functions/v1/send-push',
  'call goes to the URL stored in Vault');
select pg_temp.ok((select headers->>'x-push-secret' from net.calls limit 1) = 's3cret',
  'call carries the shared secret from Vault');

-- ---------------- Claim ----------------
select pg_temp.as_service();
create temp table c1 as select * from claim_push_batch(100);
reset role;
select pg_temp.ok((select count(distinct outbox_id) from c1) = (select count(*) from private.push_outbox where error is distinct from 'no_device'),
  'claim returns every waiting push that has a phone to go to');
select pg_temp.ok(not exists (select 1 from c1 where expo_token = 'ExponentPushToken[1]'),
  'requester''s own phone gets no ping for their request');
select pg_temp.ok((select count(*) from c1 where expo_token in ('ExponentPushToken[2]', 'ExponentPushToken[2b]'))
                  in (0, 2, 4),
  'a member with two phones gets the push on both');
select pg_temp.ok((select bool_and(ping_expires_at > now()) from c1 where kind = 'ping'), 'ping rows carry the expiry for the countdown');

select pg_temp.as_service();
select pg_temp.ok((select count(*) from claim_push_batch(100)) = 0, 'claimed rows are leased (not claimed twice)');
reset role;

-- u8 has no phone: if pinged, the row is dropped as no_device, not retried forever.
select pg_temp.ok(not exists (select 1 from private.push_outbox o
                              where o.user_id = '00000000-0000-0000-0000-000000000008' and (o.sent_at is null or o.error <> 'no_device')),
  'members without a phone are dropped as no_device');

-- ---------------- Finish ----------------
select pg_temp.as_service();
select finish_push((select array_agg(distinct outbox_id) from c1 where expo_token <> 'ExponentPushToken[3]'),
                   (select array_agg(distinct outbox_id) from c1 where expo_token = 'ExponentPushToken[3]'),
                   'DeviceNotRegistered', array['ExponentPushToken[3]']);
reset role;
select pg_temp.ok(not exists (select 1 from push_tokens where expo_token = 'ExponentPushToken[3]'),
  'tokens Expo reports as unregistered are deleted');
select pg_temp.ok((select count(*) from private.push_outbox where sent_at is null and error is null) = 0,
  'sent rows are marked sent');

-- ---------------- Requester pushes ----------------
truncate private.push_outbox;
do $$ declare r record; got int := 0; begin
  for r in select id, intercessor_id from pings
           where request_id = 'aaaaaaaa-0000-0000-0000-000000000001' and status = 'pinged' order by id limit 2 loop
    perform pg_temp.as_user(r.intercessor_id);
    perform accept_ping(r.id);
    reset role;
  end loop;
end $$;
select pg_temp.ok((select status from prayer_requests where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'covered',
  'request covered at 2 accepts');
select pg_temp.ok((select count(*) from private.push_outbox
                   where kind = 'covered' and user_id = '00000000-0000-0000-0000-000000000001') = 1,
  'requester gets one "covered" push');

select pg_temp.as_user((select intercessor_id from pings where request_id = 'aaaaaaaa-0000-0000-0000-000000000001'
                        and status = 'accepted' order by id limit 1));
select mark_prayed((select id from pings where intercessor_id = auth.uid() and status = 'accepted'
                    and request_id = 'aaaaaaaa-0000-0000-0000-000000000001'));
reset role;
select pg_temp.ok((select count(*) from private.push_outbox where kind = 'prayed') = 1,
  'requester gets a push when someone has prayed');
select pg_temp.ok(not exists (select 1 from private.push_outbox where kind in ('covered','prayed')
                              and user_id <> '00000000-0000-0000-0000-000000000001'),
  'requester pushes go only to the requester');

-- Unanswered: request 2 runs out of batches with no accepts.
update prayer_requests set batch_count = 5, current_batch_expires_at = now() - interval '1 second'
 where id = 'aaaaaaaa-0000-0000-0000-000000000002';
update pings set expires_at = now() - interval '1 second' where request_id = 'aaaaaaaa-0000-0000-0000-000000000002';
select rollover_pings();
select pg_temp.ok((select status from prayer_requests where id = 'aaaaaaaa-0000-0000-0000-000000000002') = 'unanswered',
  'request with no accepts after the last batch is unanswered');
select pg_temp.ok((select count(*) from private.push_outbox where kind = 'unanswered') = 1,
  'requester is told gently when nobody was free');

-- Cancelling sends nothing to anyone.
insert into prayer_requests (id, requester_id, input_mode, burden_text)
values ('aaaaaaaa-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','text','burden three');
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000003', 'Third');
reset role;
truncate private.push_outbox;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select cancel_intercessor_request('aaaaaaaa-0000-0000-0000-000000000003');
reset role;
select pg_temp.ok((select count(*) from private.push_outbox) = 0, 'cancelling sends no push');

-- ---------------- Stale pings are not pushed ----------------
truncate private.push_outbox;
insert into prayer_requests (id, requester_id, input_mode, burden_text)
values ('aaaaaaaa-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','text','burden four');
update pings set status = 'expired' where status = 'pinged';           -- free everyone up
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000004', 'Fourth');
reset role;
update pings set status = 'passed' where request_id = 'aaaaaaaa-0000-0000-0000-000000000004';
select pg_temp.as_service();
select pg_temp.ok((select count(*) from claim_push_batch(100)) = 0, 'a ping answered before its push went out is not pushed');
reset role;
select pg_temp.ok((select bool_and(error = 'ping_no_longer_open') from private.push_outbox), 'dropped rows say why');

-- ---------------- Retry job ----------------
truncate private.push_outbox; truncate net.calls;
insert into private.push_outbox (user_id, kind, request_id, created_at)
values ('00000000-0000-0000-0000-000000000001', 'prayed', 'aaaaaaaa-0000-0000-0000-000000000001', now() - interval '1 minute');
truncate net.calls;
select private.retry_pending_push();
select pg_temp.ok((select count(*) from net.calls) = 1, 'retry job kicks the function when pushes are waiting');
update private.push_outbox set sent_at = now();
truncate net.calls;
select private.retry_pending_push();
select pg_temp.ok((select count(*) from net.calls) = 0, 'retry job stays quiet when nothing waits');

\echo 'ALL TESTS PASSED'
