-- Behaviour tests for 20261218070000_wall_live.sql (moderator pushes, ban sign-out).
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

-- u1 moderator (Jake), u2 author, u3..u5 readers. Everyone has a phone.
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,5) i;
update profiles set guidelines_version = 1, guidelines_accepted_at = now();
update profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000000001';
insert into push_tokens (user_id, expo_token, platform)
select id, 'ExponentPushToken[' || right(id::text, 1) || ']', 'ios' from profiles;
\set MOD '00000000-0000-0000-0000-000000000001'
\set AUTHOR '00000000-0000-0000-0000-000000000002'

select pg_temp.ok(private.queue_moderation_pushes() = 0, 'empty queue: no moderator push');

select pg_temp.as_service();
create temp table p1 as select * from create_wall_post(:'AUTHOR','testimony','God set me free.','anonymous',null,'clear');
create temp table p2 as select * from create_wall_post(:'AUTHOR','testimony','Held by the check.','anonymous',null,'review');
reset role;
grant select on p1, p2 to authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-000000000003');
select report_post((select post_id from p1), 'hurtful', 'unkind');
reset role;

select pg_temp.ok(private.queue_moderation_pushes() = 1, 'new items: one push queued, for the one moderator');
select pg_temp.ok((select user_id = :'MOD' and detail = 'new:2' from private.push_outbox where kind = 'moderation'),
  'push goes to the moderator and counts both items (member report + held post)');
select pg_temp.ok(private.queue_moderation_pushes() = 0, 'same items again: no repeat push');

select pg_temp.as_service();
select pg_temp.ok((select detail from claim_push_batch() where kind = 'moderation') = 'new:2',
  'send-push receives the detail');
reset role;

-- Age the reports: 12h then 20h reminders, once each.
update reports set created_at = now() - interval '13 hours';
select pg_temp.ok(private.queue_moderation_pushes() = 1, '12 hours unresolved: reminder queued');
select pg_temp.ok((select detail from private.push_outbox where kind = 'moderation' order by id desc limit 1) = '12h',
  'reminder says 12h');
select pg_temp.ok(private.queue_moderation_pushes() = 0, '12h reminder only once');
update reports set created_at = now() - interval '21 hours';
select pg_temp.ok(private.queue_moderation_pushes() = 1, '20 hours unresolved: final reminder queued');
select pg_temp.ok((select detail from private.push_outbox where kind = 'moderation' order by id desc limit 1) = '20h',
  'final reminder says 20h');

-- An item first seen late gets one push, the most urgent one.
select pg_temp.as_user('00000000-0000-0000-0000-000000000004');
select report_post((select post_id from p1), 'spam');
reset role;
update reports set created_at = now() - interval '21 hours'
  where reporter_id = '00000000-0000-0000-0000-000000000004';
delete from moderation_reminders;  -- pretend nothing was sent for any item yet
select pg_temp.ok(private.queue_moderation_pushes() = 1, 'overdue items arriving together: still one push');

-- Members are never pushed about moderation.
select pg_temp.ok(not exists (select 1 from private.push_outbox where kind = 'moderation' and user_id <> :'MOD'),
  'only moderators get moderation pushes');

-- Ban removes the member's phones.
select pg_temp.as_user(:'MOD');
select pg_temp.ok(moderate((select post_id from p1), 'ban', 'threat') = 'banned', 'moderator bans the author');
reset role;
select pg_temp.ok(not exists (select 1 from push_tokens where user_id = :'AUTHOR'), 'banned member''s push tokens are deleted');
select pg_temp.ok(exists (select 1 from push_tokens where user_id = '00000000-0000-0000-0000-000000000003'),
  'other members keep theirs');
select pg_temp.ok((select status from wall_posts where id = (select post_id from p2)) = 'removed',
  'ban removes the held post too');

\echo 'Wall live: all checks passed'
