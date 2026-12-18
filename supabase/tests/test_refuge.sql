-- Behaviour tests for 20261218040000_refuge_limit_and_quota.sql.
-- Run on a fresh scratch DB after the stub + all migrations (not after test_v1.sql).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u::text, false); execute 'set role authenticated'; end $$;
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

\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
insert into auth.users (id) values (:'U1'), (:'U2');

select pg_temp.ok((select refuge_uses_per_day from app_settings) = 5, 'daily Refuge limit is 5');
select pg_temp.ok((select column_default from information_schema.columns
                   where table_name = 'app_settings' and column_name = 'refuge_uses_per_day') = '5',
  'column default is 5');

select pg_temp.as_user(:'U1');
select pg_temp.ok((select uses_left = 5 and daily_limit = 5 and next_use_at is null from my_refuge_quota()),
  'fresh member has 5 of 5 left');
reset role;

-- 4 uses in the last day (one 30 hours ago doesn't count), 1 by someone else
insert into prayer_requests (requester_id, input_mode, burden_text, created_at)
select :'U1', 'text', 'burden', now() - make_interval(hours => h) from unnest(array[1,2,3,4,30]) h;
insert into prayer_requests (requester_id, input_mode, burden_text) values (:'U2', 'text', 'burden');

select pg_temp.as_user(:'U1');
select pg_temp.ok((select uses_left = 1 and next_use_at is null from my_refuge_quota()),
  '4 uses in the rolling day leaves 1; older uses and other members are not counted');
reset role;
select pg_temp.ok(refuge_quota_ok(:'U1'), 'Edge Function quota check still allows the 5th');

insert into prayer_requests (requester_id, input_mode, burden_text, created_at) values (:'U1', 'text', 'burden', now());
select pg_temp.ok(not refuge_quota_ok(:'U1'), 'Edge Function quota check refuses the 6th');
select pg_temp.as_user(:'U1');
select pg_temp.ok((select uses_left = 0
                     and next_use_at between now() + interval '19 hours 59 minutes' and now() + interval '20 hours 1 minute'
                   from my_refuge_quota()),
  'at the limit, next use frees up when the oldest of the 5 turns 24 hours old (in 20h)');
reset role;

select pg_temp.as_user(:'U2');
select pg_temp.ok((select uses_left from my_refuge_quota()) = 4, 'each member sees only their own uses');
reset role;

-- refuge_begin: claims a use atomically, refuses past the limit, service role only
delete from prayer_requests where requester_id = :'U2';
select pg_temp.ok(refuge_begin(:'U2', 'text') is not null, 'refuge_begin claims a use');
select pg_temp.ok((select count(*) from prayer_requests where requester_id = :'U2' and burden_text = '') = 1,
  'the claimed use is a placeholder request');
select refuge_begin(:'U2', 'voice') from generate_series(1, 4);
select pg_temp.fails($$select refuge_begin('00000000-0000-0000-0000-000000000002', 'text')$$, 'refuge_limit',
  'refuge_begin refuses the 6th use');
select pg_temp.as_user(:'U2');
select pg_temp.fails($$select refuge_begin('00000000-0000-0000-0000-000000000002', 'text')$$, 'permission denied',
  'members cannot call refuge_begin');
reset role;

set role anon;
select pg_temp.fails($$select * from my_refuge_quota()$$, 'permission denied', 'signed-out callers cannot use my_refuge_quota');
reset role;
-- Scripture library (20261218060000)
select pg_temp.ok((select count(*) from scripture_passages where is_active and vetted_at is not null) = 95,
  '95 approved passages are active and marked vetted');
select pg_temp.ok((select count(*) from passage_struggles) = 98, 'every passage is tagged with its struggles');
select pg_temp.ok(not exists (select 1 from struggles s where not exists (
  select 1 from passage_struggles ps where ps.struggle_slug = s.slug) and s.slug <> 'demo_hidden'),
  'every struggle has at least one passage');
select pg_temp.ok((select content from scripture_passages where reference = 'Psalm 46:1-2') like 'God is our refuge and strength, a very present help in trouble.%',
  'verse text is verbatim WEB');
\echo 'test_refuge.sql: all checks passed'
