-- Behaviour tests for the V1 schema. Run after the stub + all migrations, in order.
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

-- 8 users: u1 requester, u2..u7 available intercessors, u8 lurker
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,8) i;
update profiles set is_available_to_pray = true, first_name = 'User'||right(id::text,1), last_initial='Q'
  where id <> '00000000-0000-0000-0000-000000000001' and id <> '00000000-0000-0000-0000-000000000008';
update profiles set first_name='Sarah', last_initial='m' where id='00000000-0000-0000-0000-000000000001';
update profiles set guidelines_version = 1, guidelines_accepted_at = now();
insert into struggles (slug, label) values ('anxiety','Anxiety') on conflict do nothing;
-- Replace the seeded Scripture library with two fixture passages (ids 1 and 2).
truncate scripture_passages restart identity cascade;
insert into scripture_passages (book_order, chapter, verse_start, verse_end, reference, content, embedding, is_active)
values (50,4,6,7,'Philippians 4:6-7','In nothing be anxious...', array_fill(0.1::real, array[1536])::extensions.vector, true),
       (19,23,1,1,'Psalm 23:1','Yahweh is my shepherd...', array_fill(0.2::real, array[1536])::extensions.vector, false);
insert into passage_struggles values (1,'anxiety');

-- Refuge Edge Function (service role) writes the request
insert into prayer_requests (id, requester_id, input_mode, burden_text, struggle_slug, prayer_text, share_summary)
values ('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','text',
        'My name is Sarah and I live on Elm St, I am so anxious', 'anxiety','Father, ...', null),
       ('aaaaaaaa-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','text',
        'Second burden', 'anxiety','Father, ...', null);
insert into prayer_request_scriptures values ('aaaaaaaa-0000-0000-0000-000000000001',1,1,0.9);

select pg_temp.ok((select count(*) from match_scriptures(array_fill(0.1::real, array[1536])::extensions.vector, 5)) = 1,
  'match_scriptures returns only vetted passages, max 3');

-- ---------------- Ping engine ----------------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.ok((select n between 3 and 5 from (select request_intercessors('aaaaaaaa-0000-0000-0000-000000000001','Facing heavy anxiety tonight') n offset 0) q),
  'request_intercessors dispatches 3-5 pings');
select pg_temp.ok((select count(*) from pings) = 0, 'requester cannot see pings (intercessor identities hidden)');
select pg_temp.ok((select status from prayer_requests where id='aaaaaaaa-0000-0000-0000-000000000001') = 'pinging',
  'requester sees own request status');
select pg_temp.fails($$select request_intercessors('aaaaaaaa-0000-0000-0000-000000000001','again')$$, 'Already sent',
  'cannot re-send a request');
reset role;
insert into prayer_requests (id, requester_id, input_mode, burden_text, crisis_flag)
values ('aaaaaaaa-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','text','crisis text', true);
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select request_intercessors('aaaaaaaa-0000-0000-0000-000000000009','help')$$, 'crisis_hotline_only',
  'crisis-flagged request is never sent to intercessors');
reset role;

select pg_temp.ok(not exists (select 1 from pings where intercessor_id='00000000-0000-0000-0000-000000000001'),
  'requester is never pinged for their own request');

create temp table batch1 as select intercessor_id, id from pings where request_id='aaaaaaaa-0000-0000-0000-000000000001';
grant select on batch1 to authenticated;

-- intercessor view
select pg_temp.as_user((select intercessor_id from batch1 limit 1));
select pg_temp.ok((select count(*) from prayer_requests) = 0, 'intercessor cannot read prayer_requests');
select pg_temp.ok((select share_summary from get_my_pings()) = 'Facing heavy anxiety tonight', 'intercessor sees approved summary');
select pg_temp.ok((select scriptures from get_my_pings()) is null, 'scripture hidden until accepted');
select pg_temp.fails($$update pings set status='accepted'$$, 'permission denied', 'intercessor cannot write pings directly');
reset role;

-- three intercessors try to accept; only two succeed
do $$ declare r record; got int := 0; i int := 0; begin
  for r in select * from batch1 order by intercessor_id loop
    i := i + 1; exit when i > 3;
    perform pg_temp.as_user(r.intercessor_id);
    if accept_ping(r.id) then got := got + 1; end if;
    reset role;
  end loop;
  perform pg_temp.ok(got = 2, 'only 2 of 3 acceptances succeed');
end $$;
select pg_temp.ok((select status from prayer_requests where id='aaaaaaaa-0000-0000-0000-000000000001') = 'covered', 'request closes at 2 accepts');
select pg_temp.ok(not exists (select 1 from pings where request_id='aaaaaaaa-0000-0000-0000-000000000001' and status='pinged'),
  'remaining pings closed');

select pg_temp.as_user((select intercessor_id from pings where status='accepted' limit 1));
select pg_temp.ok(jsonb_array_length((select scriptures from get_my_pings() limit 1)) = 1, 'accepted intercessor sees scripture');
select mark_prayed((select id from pings where status='accepted' and intercessor_id = auth.uid()));
reset role;
select pg_temp.ok((select prayed_count from prayer_requests where id='aaaaaaaa-0000-0000-0000-000000000001') = 1, 'I Have Prayed increments counter');

-- rollover
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select request_intercessors('aaaaaaaa-0000-0000-0000-000000000002','Second');
reset role;
create temp table b2 as select intercessor_id from pings where request_id='aaaaaaaa-0000-0000-0000-000000000002';
update pings set expires_at = now() - interval '1 second' where request_id='aaaaaaaa-0000-0000-0000-000000000002';
update prayer_requests set current_batch_expires_at = now() - interval '1 second' where id='aaaaaaaa-0000-0000-0000-000000000002';
select rollover_pings();
select pg_temp.ok((select batch_count from prayer_requests where id='aaaaaaaa-0000-0000-0000-000000000002') = 2, 'rollover sends batch 2');
select pg_temp.ok(not exists (select 1 from pings where request_id='aaaaaaaa-0000-0000-0000-000000000002' and batch_no=2
  and intercessor_id in (select intercessor_id from b2)), 'batch 2 is all fresh intercessors');
select pg_temp.ok((select count(*) from pings where request_id='aaaaaaaa-0000-0000-0000-000000000002' and status='expired') = (select count(*) from b2),
  'batch 1 pings marked expired');

-- ---------------- The Wall ----------------
\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
select pg_temp.as_user(:'U2');
select pg_temp.fails($$insert into wall_posts (author_id, category, body) values (auth.uid(),'scripture','direct')$$,
  'permission denied', 'members cannot insert posts directly (must pass the pre-post check)');
select pg_temp.fails($$select * from create_wall_post(auth.uid(),'scripture','x','anonymous',null,'clear')$$,
  'permission denied', 'members cannot call create_wall_post');
reset role;

select pg_temp.as_service();
create temp table p1 as select * from create_wall_post(:'U1','testimony','God was faithful this week.','anonymous',null,'clear');
create temp table p2 as select * from create_wall_post(:'U1','answered_prayer','Job came through!','first_name',null,'clear');
select pg_temp.fails($$select * from create_wall_post('00000000-0000-0000-0000-000000000001','scripture','third','anonymous',null,'clear')$$,
  'wall_post_limit', '3rd post in 24h is rejected by the server');
create temp table p3 as select * from create_wall_post(:'U1','scripture','I am not sure about this','anonymous',null,'review');
select pg_temp.ok((select status from p3) = 'pending_review', 'held post does not count toward the cap and waits for review');
select pg_temp.fails(format('select * from create_wall_post(%L,%L,%L,%L,null,%L)', :'U2','testimony', repeat('word ', 301),'anonymous','clear'),
  'wall_post_too_long', '301 words rejected');
reset role;
grant select on p1, p2, p3 to authenticated, service_role;

select pg_temp.as_user(:'U1');
select delete_my_wall_post((select post_id from p1));
reset role;
select pg_temp.as_service();
select pg_temp.fails($$select * from create_wall_post('00000000-0000-0000-0000-000000000001','scripture','after delete','anonymous',null,'clear')$$,
  'wall_post_limit', 'deleting a post does not free up a slot');
reset role;
select pg_temp.as_user(:'U1');
select pg_temp.ok((select posts_left from my_wall_quota()) = 0 and (select next_post_at from my_wall_quota()) > now(), 'quota RPC reports next slot');
select pg_temp.ok((select author_label from wall_posts where display_mode='first_name') = 'Sarah M.', 'opt-in label is "Sarah M."');
select pg_temp.ok((select status from wall_posts where id=(select post_id from p3)) = 'pending_review', 'author sees own held post');
reset role;

select pg_temp.as_user(:'U2');
select pg_temp.ok((select count(*) from wall_posts) = 0, 'other members cannot read raw wall_posts (author_id hidden)');
select pg_temp.ok((select count(*) from get_wall_feed()) = 1, 'feed shows live posts only (not deleted or held)');
select pg_temp.ok((select author_label from get_wall_feed()) = 'Sarah M.', 'feed shows label, not identity');
insert into amens (post_id, user_id) select id, auth.uid() from get_wall_feed();
select pg_temp.fails($$insert into amens (post_id, user_id) select id, auth.uid() from get_wall_feed()$$, 'duplicate', 'one Amen per member');
select pg_temp.ok((select amen_count = 1 and amened_by_me from get_wall_feed()), 'Amen count + amened_by_me');
select pg_temp.fails($$update profiles set role='admin' where id=auth.uid()$$, 'permission denied', 'cannot promote self');

-- block
select block_author((select id from get_wall_feed()));
select pg_temp.ok((select count(*) from get_wall_feed()) = 0, 'blocked author disappears from feed');
select pg_temp.fails($$select blocked_id from blocks$$, 'permission denied', 'blocker cannot read blocks table');
select pg_temp.ok((select snippet from my_blocked_authors()) = 'Job came through!', 'block list shows post snippet');
select unblock((select block_id from my_blocked_authors()));
select pg_temp.ok((select count(*) from get_wall_feed()) = 1, 'unblock restores feed');
reset role;

-- report: hides for reporter at once; 2 normal reports don't hide for everyone, 3rd does
do $$ declare u int; begin
  for u in 2..3 loop
    perform pg_temp.as_user(('00000000-0000-0000-0000-00000000000'||u)::uuid);
    perform report_post((select post_id from p2), 'spam', 'selling stuff');
    reset role;
  end loop;
end $$;
select pg_temp.as_user(:'U2');
select pg_temp.ok((select count(*) from get_wall_feed()) = 0, 'reported post leaves the reporter''s feed at once');
reset role;
select pg_temp.ok((select status from wall_posts where id=(select post_id from p2)) = 'live', '2 reports: still live for others');
select pg_temp.as_user('00000000-0000-0000-0000-000000000004');
select pg_temp.ok((select count(*) from get_wall_feed()) = 1, 'non-reporters still see it');
select report_post((select post_id from p2), 'hurtful');
reset role;
select pg_temp.ok((select status from wall_posts where id=(select post_id from p2)) = 'hidden', '3 distinct reports hide for everyone');

-- moderator queue: opted-in first name only
update profiles set role='moderator' where id='00000000-0000-0000-0000-000000000008';
select pg_temp.as_user(:'U2');
select pg_temp.fails($$select * from get_moderation_queue()$$, 'Forbidden', 'members cannot open the queue');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-000000000008');
select pg_temp.ok((select count(*) from get_moderation_queue()) = 2, 'queue holds the reported post and the held post');
select pg_temp.ok((select author_name from get_moderation_queue() where post_id=(select post_id from p2)) = 'Sarah',
  'opted-in author -> moderator sees first name only');
select pg_temp.ok((select author_name from get_moderation_queue() where post_id=(select post_id from p3)) is null,
  'anonymous post -> moderator sees no name');
select pg_temp.ok((select report_count = 3 and (reasons->>'spam')::int = 2 from get_moderation_queue() where post_id=(select post_id from p2)),
  'queue shows report count and reasons');
select pg_temp.ok((select count(*) from profiles) = 1, 'moderator cannot read other profiles');
select pg_temp.ok(moderate((select post_id from p3), 'keep') = 'kept', 'moderator approves held post');
-- 1st strike: notice
select pg_temp.ok(moderate((select post_id from p2), 'remove', 'spam') = 'notice', '1st removal -> notice');
reset role;
select pg_temp.ok(not exists (select 1 from reports where wall_post_id=(select post_id from p2) and status='open'), 'all reports on the post close');
select pg_temp.ok((select array_agg(kind::text order by created_at) from member_notices where user_id=:'U1') = array['post_approved','post_removed'],
  'author gets in-app notices (approved, removed)');

-- strikes: false_teaching never counts; 2nd real strike pauses; 3rd bans
update wall_posts set published_at = now() - interval '2 days', created_at = now() - interval '2 days' where author_id=:'U1';
select pg_temp.as_service();
create temp table p4 as select * from create_wall_post(:'U1','scripture','A claim','anonymous',null,'clear');
create temp table p5 as select * from create_wall_post(:'U1','testimony','Another','anonymous',null,'clear');
reset role;
grant select on p4, p5 to authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000008');
select pg_temp.ok(moderate((select post_id from p4), 'remove', 'false_teaching') = 'notice', '"Not backed by Scripture" removal is a notice');
reset role;
select pg_temp.ok((select count(*) from moderation_actions where target_user_id=:'U1' and is_strike) = 1, 'and is not a strike');
select pg_temp.as_user('00000000-0000-0000-0000-000000000008');
select pg_temp.ok(moderate((select post_id from p5), 'remove', 'hurtful') = 'paused', '2nd strike -> 7-day posting pause');
reset role;
update wall_posts set published_at = now() - interval '2 days', created_at = now() - interval '2 days' where author_id=:'U1';
select pg_temp.as_service();
select pg_temp.fails($$select * from create_wall_post('00000000-0000-0000-0000-000000000001','scripture','x','anonymous',null,'clear')$$,
  'posting_paused', 'paused member cannot post');
reset role;

-- severe: 1 threat report hides at once; removal = instant ban
select pg_temp.as_service();
create temp table p6 as select * from create_wall_post(:'U2','testimony','something threatening','anonymous',null,'clear');
reset role;
grant select on p6 to authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-000000000005');
select report_post((select post_id from p6), 'threat');
reset role;
select pg_temp.ok((select status from wall_posts where id=(select post_id from p6)) = 'hidden', '1 threat report hides for everyone');
select pg_temp.as_user('00000000-0000-0000-0000-000000000008');
select pg_temp.ok(moderate((select post_id from p6), 'remove', 'threat') = 'banned', 'threat removal -> instant ban');
reset role;
select pg_temp.ok((select status = 'banned' and not is_available_to_pray from profiles where id=:'U2'), 'banned: out of the intercessor pool');

-- block signal: 2 members block the same author within 7 days -> queue
select pg_temp.as_service();
update profiles set posting_paused_until = null where id = :'U1';
create temp table p7 as select * from create_wall_post('00000000-0000-0000-0000-000000000003','testimony','borderline','anonymous',null,'clear');
reset role;
grant select on p7 to authenticated;
do $$ declare u int; begin
  for u in 4..5 loop
    perform pg_temp.as_user(('00000000-0000-0000-0000-00000000000'||u)::uuid);
    perform block_author((select post_id from p7));
    reset role;
  end loop;
end $$;
select pg_temp.ok(exists (select 1 from reports where wall_post_id=(select post_id from p7) and source='block_signal'), '2 blocks in 7 days queue the author''s post');

-- reminders: new now, 12h later, 20h later, each once
select pg_temp.as_service();
select pg_temp.ok((select count(*) from claim_moderation_reminders() where stage='new') >= 1, 'new-item reminder claimed');
select pg_temp.ok((select count(*) from claim_moderation_reminders()) = 0, 'reminders are sent once');
reset role;
update reports set created_at = now() - interval '13 hours' where wall_post_id=(select post_id from p7);
select pg_temp.as_service();
select pg_temp.ok((select array_agg(stage) from claim_moderation_reminders()) = array['12h'], '12h reminder');
reset role;

-- account deletion: keep posts anonymous and unlinked
select pg_temp.as_service();
create temp table p8 as select * from create_wall_post('00000000-0000-0000-0000-000000000006','testimony','keep me','first_name',null,'clear');
create temp table p9 as select * from create_wall_post('00000000-0000-0000-0000-000000000007','testimony','delete me','anonymous',null,'clear');
reset role;
update profiles set keep_wall_posts_on_delete = true where id='00000000-0000-0000-0000-000000000006';
delete from auth.users where id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007');
select pg_temp.ok((select author_id is null and author_label = 'A brother or sister in Christ' from wall_posts where id=(select post_id from p8)),
  'kept post survives deletion, unlinked and anonymous');
select pg_temp.ok(not exists (select 1 from wall_posts where id=(select post_id from p9)), 'default deletion removes posts');

-- Refuge (renamed from Sword, 2026-12-18): quota, grants, storage
select pg_temp.ok(refuge_quota_ok('00000000-0000-0000-0000-000000000001'), 'refuge quota ok under the daily cap');
update app_settings set refuge_uses_per_day = 2;
select pg_temp.ok(not refuge_quota_ok('00000000-0000-0000-0000-000000000001'), 'refuge quota reached at refuge_uses_per_day');
update app_settings set refuge_uses_per_day = 20;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.fails($$select refuge_quota_ok('00000000-0000-0000-0000-000000000001')$$, 'permission denied', 'members cannot call refuge_quota_ok');
reset role;
select pg_temp.ok(exists (select 1 from storage.buckets where id = 'refuge-audio' and not public), 'private refuge-audio bucket exists');
select pg_temp.ok((select count(*) from pg_policies where policyname like 'refuge_audio_%') = 3
  and not exists (select 1 from pg_policies where policyname like 'sword_%'), 'audio policies renamed');
select pg_temp.ok(to_regprocedure('public.sword_quota_ok(uuid)') is null, 'old sword_quota_ok is gone');

-- anon has nothing
set role anon;
select pg_temp.fails($$select * from get_wall_feed()$$, 'permission denied', 'anon cannot call feed');
select pg_temp.fails($$select * from profiles$$, 'permission denied', 'anon cannot read profiles');
reset role;
\echo ALL TESTS PASSED
