-- Behaviour tests for 20261223020000_signup_alerts.sql.
-- Run on a fresh database after the stub and every migration in order. Fakes pg_net and Vault.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;

insert into public.waitlist (email) values ('early@example.com');
insert into private.signup_alert_people (kind, person) values ('waitlist', 'early@example.com');   -- as the migration does
select private.send_signup_alert();                       -- not configured: no error

create schema net;
create table net.sent (id bigint generated always as identity, url text, body jsonb, headers jsonb);
create table net._http_response (id bigint, status_code int);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint
language sql as $$ insert into net.sent (url, body, headers) values (url, body, headers) returning id $$;
create view pg_temp.alerts as select id, body from net.sent where url = 'https://api.resend.com/emails';
create view pg_temp.last_alert as select * from pg_temp.alerts order by id desc limit 1;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('resend_events_key', 're_test');

insert into public.waitlist (email) values ('one@example.com');
select private.send_signup_alert();
select pg_temp.ok((select count(*) from pg_temp.alerts) = 0, 'sends nothing without an address to alert');
insert into vault.decrypted_secrets values ('signup_alert_to', 'owner@example.com');
select private.send_signup_alert();
select pg_temp.ok((select body->>'subject' = 'New waitlist sign-up (#2)' and body->'to' = '["owner@example.com"]'
  and body->>'text' like '%one@example.com%' and body->>'text' not like '%early@%' from pg_temp.last_alert),
  'announces a new sign-up with the total, not people from before');
select private.send_signup_alert();
select pg_temp.ok((select count(*) from pg_temp.alerts) = 1, 'announces each person once');

insert into public.waitlist (email) values ('test@resend.dev');
insert into auth.users (email) values ('unconfirmed@example.com');
select private.send_signup_alert();
select pg_temp.ok((select count(*) from pg_temp.alerts) = 1, 'ignores test addresses and unconfirmed accounts');
update auth.users set email_confirmed_at = now();
select private.send_signup_alert();
select pg_temp.ok((select body->>'subject' = 'New app user (#1)' and body::text not like '%unconfirmed@%'
  from pg_temp.last_alert), 'announces a confirmed app user without their address');

insert into public.waitlist (email) values ('three@example.com'), ('four@example.com');
insert into auth.users (email, email_confirmed_at) values ('m2@example.com', now());
select private.send_signup_alert();
select pg_temp.ok((select body->>'subject' = '2 new waitlist sign-ups (#4) and new app user (#2)'
  from pg_temp.last_alert), 'groups people who joined together');

insert into net._http_response select id, 429 from pg_temp.last_alert;
select private.send_signup_alert();
select pg_temp.ok((select count(*) from pg_temp.alerts) = 3, 'waits after a refusal');
update private.signup_alerts set created_at = created_at - interval '61 minutes' where failed;
select private.send_signup_alert();
select pg_temp.ok((select count(*) = 4 from pg_temp.alerts) and (select body->>'subject' =
  '2 new waitlist sign-ups (#4) and new app user (#2)' from pg_temp.last_alert), 'then announces the same people again');

do $$ begin for i in 1..20 loop
  insert into public.waitlist (email) values ('n' || i || '@example.com');
  perform private.send_signup_alert();
end loop; end $$;
select pg_temp.ok((select count(*) from private.signup_alerts where not failed) = 10, 'at most 10 alerts in 24 hours');
update private.signup_alerts set created_at = created_at - interval '25 hours';
select private.send_signup_alert();
select pg_temp.ok((select body->>'subject' = '13 new waitlist sign-ups (#24)' from pg_temp.last_alert),
  'the held ones arrive together');

-- 79 waitlist emails today: only 1 alert a day.
insert into public.waitlist (email, emails_started_at)
  select 'c' || g || '@example.com', now() - interval '3 days 1 hour' from generate_series(1, 79) g;
select private.send_signup_alert();
select pg_temp.ok((select count(*) from private.signup_alerts where created_at > now() - interval '24 hours') = 1,
  'holds alerts when waitlist emails are using up the day');
update private.signup_alerts set created_at = created_at - interval '25 hours';
select private.send_signup_alert();
select pg_temp.ok((select body->>'subject' = '79 new waitlist sign-ups (#103)' and body->>'text' like '%...and 54 more.%'
  from pg_temp.last_alert), 'still sends one that day, listing 25 people');

delete from auth.users;
select private.send_signup_alert();
select pg_temp.ok((select count(*) from private.signup_alert_people where kind = 'member') = 0, 'forgets deleted accounts');

set role anon;
do $$ begin perform private.send_signup_alert(); raise exception 'FAIL  anon could call it';
exception when insufficient_privilege then raise notice 'PASS  anon cannot send alerts'; end $$;
do $$ begin perform 1 from private.signups; raise exception 'FAIL  anon could read sign-ups';
exception when insufficient_privilege then raise notice 'PASS  anon cannot read sign-ups'; end $$;
