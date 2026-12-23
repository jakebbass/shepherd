-- Behaviour tests for 20261223010000_waitlist_emails.sql.
-- Run on a fresh database after the stub and every migration in order. Fakes pg_net and Vault.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;

-- Before anything is configured, joining still works.
set role anon;
select public.join_waitlist('early@example.com', 'site-emails');
reset role;
select pg_temp.ok((select emails_started_at is null from public.waitlist), 'joins and waits when not configured');

create schema net;
create table net.sent (id bigint generated always as identity, url text, body jsonb, headers jsonb);
create table net._http_response (id bigint, status_code int);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint
language sql as $$ insert into net.sent (url, body, headers) values (url, body, headers) returning id $$;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);

select private.start_waitlist_emails();
select pg_temp.ok((select count(*) from net.sent) = 0, 'sends nothing without a key');

insert into vault.decrypted_secrets values ('resend_events_key', 're_test');
set role anon;
select public.join_waitlist('Friend@example.com', 'site-emails');
select public.join_waitlist('friend@example.com', 'site-emails');
select public.join_waitlist('old-form@example.com');
reset role;
select pg_temp.ok((select array_agg(body->>'email' order by id) from net.sent)
  = array['early@example.com', 'friend@example.com'], 'starts new and waiting people once each, not the old form');
select pg_temp.ok((select bool_and(body->>'event' = 'waitlist.joined' and url = 'https://api.resend.com/events/send'
  and headers->>'Authorization' = 'Bearer re_test') from net.sent), 'sends the event Resend listens for');

insert into net._http_response select emails_request_id, case email when 'friend@example.com' then 500 else 200 end
  from public.waitlist where emails_request_id is not null;
select private.start_waitlist_emails();
select pg_temp.ok((select count(*) from net.sent where body->>'email' = 'friend@example.com') = 2, 'retries a refused event');
select pg_temp.ok((select count(*) from net.sent where body->>'email' = 'early@example.com') = 1, 'does not repeat a delivered one');
insert into net._http_response select emails_request_id, 500 from public.waitlist where email = 'friend@example.com';
select private.start_waitlist_emails();
insert into net._http_response select emails_request_id, 500 from public.waitlist where email = 'friend@example.com';
select private.start_waitlist_emails();
select pg_temp.ok((select count(*) from net.sent where body->>'email' = 'friend@example.com') = 3, 'gives up after 3 tries');

insert into public.waitlist (email, source) select 'n' || g || '@example.com', 'site-emails' from generate_series(1, 60) g;
select pg_temp.ok((select count(*) from public.waitlist where emails_started_at is not null) = 30, 'starts at most 30 in 24 hours');
update public.waitlist set emails_started_at = emails_started_at - interval '25 hours';
select private.start_waitlist_emails();
select pg_temp.ok((select count(*) from public.waitlist where emails_started_at is not null) = 60, 'the rest follow the next day');

drop table net.sent cascade;                              -- pg_net broken
set role anon;
select public.join_waitlist('late@example.com', 'site-emails');
reset role;
select pg_temp.ok((select count(*) from public.waitlist where email = 'late@example.com') = 1, 'a sending error never loses the sign-up');

set role anon;
do $$ begin perform private.start_waitlist_emails(); raise exception 'FAIL  anon could call it';
exception when insufficient_privilege then raise notice 'PASS  anon cannot start emails'; end $$;
