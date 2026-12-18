-- Behaviour tests for Wall topics (20261218010000_wall_topics.sql).
-- Run on a fresh scratch DB after the stub + all migrations (not after test_v1.sql).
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

insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,3) i;
update profiles set guidelines_version = 1, guidelines_accepted_at = now();
insert into struggles (slug, label) values ('demo_hidden', 'Not on the Wall');
\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
\set U3 '00000000-0000-0000-0000-000000000003'

select pg_temp.as_user(:'U3');
select pg_temp.ok((select array_agg(label) from get_wall_topics())[1:4]
  = array['Overcoming Lust','Learning to Forgive','Being Patient','Building Faith'],
  'picker lists Jake''s four topics first, in order');
select pg_temp.ok(not exists (select 1 from get_wall_topics() where slug = 'demo_hidden'),
  'struggles not marked on_wall are not offered');
reset role;

select pg_temp.as_service();
create temp table t1 as select * from create_wall_post(:'U1','testimony','Free for a year now.','anonymous',null,'clear',null,'lust');
create temp table t2 as select * from create_wall_post(:'U2','testimony','I forgave my father.','anonymous',null,'clear',null,'unforgiveness');
create temp table t3 as select * from create_wall_post(:'U2','answered_prayer','No topic on this one.','anonymous',null,'clear');
select pg_temp.fails($$select * from create_wall_post('00000000-0000-0000-0000-000000000003','testimony','x','anonymous',null,'clear',null,'made_up')$$,
  'wall_unknown_topic', 'unknown topic is refused');
select pg_temp.fails($$select * from create_wall_post('00000000-0000-0000-0000-000000000003','testimony','x','anonymous',null,'clear',null,'demo_hidden')$$,
  'wall_unknown_topic', 'topic not offered on the Wall is refused');
reset role;
grant select on t1, t2, t3 to authenticated;

select pg_temp.as_user(:'U3');
select pg_temp.ok((select count(*) from get_wall_feed()) = 3, 'unfiltered feed shows all posts, with or without topic');
select pg_temp.ok((select array_agg(body) from get_wall_feed(p_topic => 'lust')) = array['Free for a year now.'],
  'topic filter returns only that topic');
select pg_temp.ok((select topic_label from get_wall_feed(p_topic => 'unforgiveness')) = 'Learning to Forgive',
  'feed carries the topic label');
select pg_temp.ok((select count(*) from get_wall_feed(p_category => 'testimony', p_topic => 'lust')) = 1,
  'category and topic filters combine');
select pg_temp.ok((select topic_slug from get_wall_feed() where body = 'No topic on this one.') is null,
  'post without topic has null topic');
select pg_temp.fails(format('select set_my_wall_post_topic(%L, %L)', (select post_id from t1), 'anger'),
  'Not found', 'members cannot change the topic on someone else''s post');
select pg_temp.fails($$select * from create_wall_post(auth.uid(),'testimony','x','anonymous',null,'clear',null,'lust')$$,
  'permission denied', 'members still cannot call create_wall_post');
reset role;

select pg_temp.as_user(:'U1');
select set_my_wall_post_topic((select post_id from t1), 'addiction');
select pg_temp.ok((select topic_label from get_wall_feed() where is_mine) = 'Breaking Addiction',
  'author can change their own post''s topic');
select set_my_wall_post_topic((select post_id from t1), null);
select pg_temp.ok((select topic_slug from get_wall_feed() where is_mine) is null, 'author can clear the topic');
reset role;

set role anon;
select pg_temp.fails('select * from get_wall_topics()', 'permission denied', 'signed-out users cannot list topics via RPC');
reset role;
\echo 'Wall topics: all checks passed'
