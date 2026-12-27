-- Behaviour tests for 20261227200000_waitlist_channel.sql.
-- Run on a fresh database after the stub and every migration in order.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;

set role anon;
select public.join_waitlist(p_email => 'old@example.com', p_source => 'site-emails');
select public.join_waitlist('new@example.com', 'site-emails', ' Insta<gram> ', true, true);
select public.join_waitlist('long@example.com', 'site-emails', repeat('x', 200));
select public.join_waitlist('blank@example.com', 'site-emails', '!!', null, null);
select public.join_waitlist('old@example.com', 'site-emails', 'tiktok', true, true);
select public.join_waitlist('new@example.com', 'site-emails', 'tiktok', false, false);
reset role;

select pg_temp.ok((select (channel, wants_to_pray, updates_ok) = ('instagram', true, true)
  from public.waitlist where email = 'new@example.com'), 'stores a cleaned channel, prayer and updates, and joining again never undoes them');
select pg_temp.ok((select wants_to_pray and channel is null and not updates_ok
  from public.waitlist where email = 'old@example.com'), 'someone already on the list can offer prayer and nothing else changes');
select pg_temp.ok((select char_length(channel) = 40 from public.waitlist where email = 'long@example.com'), 'caps the channel length');
select pg_temp.ok((select channel is null and not wants_to_pray and not updates_ok
  from public.waitlist where email = 'blank@example.com'), 'empty answers are stored as none');
select pg_temp.ok((select count(*) from pg_proc where proname = 'join_waitlist') = 1, 'only one join_waitlist exists');
