-- Behaviour tests for 20261218080000_notification_settings.sql, plus a full
-- account deletion with every kind of data a member can have.
-- Run on a fresh scratch DB after the stub + all migrations.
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

-- u1 requester + moderator, u2..u5 members. Everyone has a phone.
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,5) i;
update profiles set guidelines_version = 1, guidelines_accepted_at = now(), is_available_to_pray = true;
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000000001';
insert into push_tokens (user_id, expo_token, platform)
select id, 'ExponentPushToken[' || right(id::text, 1) || ']', 'ios' from profiles;
\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
\set U3 '00000000-0000-0000-0000-000000000003'

-- ============================ Notification settings ============================
select pg_temp.ok((select bool_and(notify_request_updates and notify_moderation and notify_pings) from profiles),
  'every notification setting starts on');

select pg_temp.as_user(:'U1');
update profiles set notify_request_updates = false, notify_moderation = false where id = auth.uid();
select pg_temp.ok((select not notify_request_updates and not notify_moderation from profiles where id = auth.uid()),
  'a member can turn their own notifications off');
update profiles set notify_request_updates = false where id = '00000000-0000-0000-0000-000000000002';
reset role;
select pg_temp.ok((select notify_request_updates from profiles where id = :'U2'),
  'a member cannot change someone else''s settings');

insert into prayer_requests (id, requester_id, input_mode, burden_text, share_summary)
values ('aaaaaaaa-0000-0000-0000-000000000001', :'U1', 'text', 'burden', 'x');
insert into private.push_outbox (user_id, kind, request_id) values
  (:'U1', 'covered',    'aaaaaaaa-0000-0000-0000-000000000001'),
  (:'U1', 'prayed',     'aaaaaaaa-0000-0000-0000-000000000001'),
  (:'U1', 'unanswered', 'aaaaaaaa-0000-0000-0000-000000000001');
insert into private.push_outbox (user_id, kind, detail) values (:'U1', 'moderation', 'new:1');

select pg_temp.as_service();
create temp table c1 as select * from claim_push_batch(100);
reset role;
select pg_temp.ok(not exists (select 1 from c1), 'nothing is sent to a member who turned those pushes off');
select pg_temp.ok((select count(*) from private.push_outbox where error = 'muted') = 4,
  'muted pushes are dropped (marked muted), not retried');

-- Turn them back on: new pushes flow again.
update profiles set notify_request_updates = true, notify_moderation = true where id = :'U1';
insert into private.push_outbox (user_id, kind, request_id) values (:'U1', 'prayed', 'aaaaaaaa-0000-0000-0000-000000000001');
insert into private.push_outbox (user_id, kind, detail) values (:'U1', 'moderation', '12h');
select pg_temp.as_service();
create temp table c2 as select * from claim_push_batch(100);
reset role;
select pg_temp.ok((select count(*) from c2) = 2, 'turned back on: request updates and moderation pushes are sent');

-- Request updates off does not mute moderation, and the other way round.
update profiles set notify_request_updates = false where id = :'U1';
insert into private.push_outbox (user_id, kind, request_id) values (:'U1', 'covered', 'aaaaaaaa-0000-0000-0000-000000000001');
insert into private.push_outbox (user_id, kind, detail) values (:'U1', 'moderation', '20h');
select pg_temp.as_service();
create temp table c3 as select * from claim_push_batch(100);
reset role;
select pg_temp.ok((select array_agg(kind) from c3) = array['moderation'], 'each setting mutes only its own pushes');

-- Ping pushes: notify_pings off mutes an already-queued ping.
select pg_temp.as_user(:'U1');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000001', 'Pray for me');
reset role;
update profiles set notify_pings = false
 where id in (select intercessor_id from pings where request_id = 'aaaaaaaa-0000-0000-0000-000000000001');
select pg_temp.as_service();
create temp table c4 as select * from claim_push_batch(100);
reset role;
select pg_temp.ok(not exists (select 1 from c4 where kind = 'ping'), 'ping pushes respect notify_pings');

-- ============================ Account deletion ============================
-- Give u2 one of everything, then delete the auth user the way the
-- delete-account Edge Function does (auth.admin.deleteUser).
insert into health_data_consents (user_id, consent_version) values (:'U2', 1);
insert into prayer_requests (id, requester_id, input_mode, burden_text, share_summary)
values ('aaaaaaaa-0000-0000-0000-000000000002', :'U2', 'text', 'my burden', 'x');
insert into prayer_request_scriptures (request_id, passage_id, rank)
select 'aaaaaaaa-0000-0000-0000-000000000002', id, 1 from scripture_passages limit 1;
insert into saved_prayers (user_id, request_id, prayer_text) values (:'U2', 'aaaaaaaa-0000-0000-0000-000000000002', 'Lord, hold them.');
insert into private.push_outbox (user_id, kind, request_id) values (:'U2', 'prayed', 'aaaaaaaa-0000-0000-0000-000000000002');
select pg_temp.as_service();
create temp table pk as select * from create_wall_post(:'U2', 'testimony', 'Kept testimony', 'first_name', null, 'clear');
create temp table pr as select * from create_wall_post(:'U3', 'testimony', 'Someone else''s post', 'anonymous', null, 'clear');
reset role;
grant select on pk, pr to authenticated;
select pg_temp.as_user(:'U2');
insert into amens (post_id, user_id) values ((select post_id from pr), auth.uid());
select report_post((select post_id from pr), 'spam', 'u2 report');
reset role;
select pg_temp.as_user(:'U3');
select block_author((select post_id from pk));
reset role;
insert into member_notices (user_id, kind) values (:'U2', 'post_removed');

-- Choice: keep posts anonymous and unlinked.
select pg_temp.as_user(:'U2');
update profiles set keep_wall_posts_on_delete = true where id = auth.uid();
reset role;
delete from auth.users where id = :'U2';

select pg_temp.ok(not exists (select 1 from profiles where id = :'U2'), 'profile is gone');
select pg_temp.ok(not exists (select 1 from prayer_requests where requester_id = :'U2')
                  and not exists (select 1 from prayer_request_scriptures where request_id = 'aaaaaaaa-0000-0000-0000-000000000002')
                  and not exists (select 1 from saved_prayers where request_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  'Refuge requests, their Scripture and saved prayers are gone');
select pg_temp.ok(not exists (select 1 from health_data_consents where user_id = :'U2'), 'health-data consents are gone');
select pg_temp.ok(not exists (select 1 from push_tokens where user_id = :'U2')
                  and not exists (select 1 from private.push_outbox where user_id = :'U2'),
  'push tokens and queued pushes are gone');
select pg_temp.ok(not exists (select 1 from blocks where blocked_id = :'U2')
                  and not exists (select 1 from amens where user_id = :'U2')
                  and not exists (select 1 from member_notices where user_id = :'U2'),
  'blocks, Amens and notices are gone');
select pg_temp.ok((select author_id is null and display_mode = 'anonymous' and author_label = 'A brother or sister in Christ'
                   from wall_posts where id = (select post_id from pk)),
  'kept post stays, anonymous with no link to the account');
select pg_temp.ok(exists (select 1 from wall_posts where id = (select post_id from pr)), 'other members'' posts are untouched');

-- Default choice: posts removed.
select pg_temp.as_service();
create temp table p3 as select * from create_wall_post(:'U3', 'testimony', 'Remove me', 'anonymous', null, 'clear');
reset role;
delete from auth.users where id = :'U3';
select pg_temp.ok(not exists (select 1 from wall_posts where id in (select post_id from p3 union select post_id from pr)),
  'default: every post of theirs is removed');
