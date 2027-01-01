-- Behaviour tests for 20270101010000_renewal_reminders.sql.
-- Run on a fresh database after the stub and every migration in order. Fakes pg_net and Vault.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(cond boolean, label text) returns void language plpgsql as $$
begin if cond then raise notice 'PASS  %', label; else raise exception 'FAIL  %', label; end if; end $$;

select private.send_renewal_reminders();                  -- not configured: no error
create schema net;
create table net.sent (id bigint generated always as identity, body jsonb, headers jsonb);
create table net._http_response (id bigint, status_code int);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint
language sql as $$ insert into net.sent (body, headers) values (body, headers) returning id $$;
create schema vault;
create table vault.decrypted_secrets (name text, decrypted_secret text);

-- name, days until renewal, will renew, billing issue, period, product
create function pg_temp.member(n text, days numeric, renew boolean, issue boolean, per text, prod text) returns void
language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (u, n || '@example.com');
  insert into public.profiles (id) values (u) on conflict do nothing;
  update public.profiles set first_name = n, entitlement_active = true, entitlement_will_renew = renew,
    entitlement_billing_issue = issue, entitlement_period = per, entitlement_product = prod,
    entitlement_expires_at = now() + make_interval(mins => (days * 1440)::int) where id = u;
end $$;
select pg_temp.member('Trial', 6.9, true, false, 'trial', 'shepherd_annual');
select pg_temp.member('Monthly', 6.5, true, false, 'normal', 'shepherd_montly');
select pg_temp.member('Later', 7.5, true, false, 'normal', 'shepherd_annual');
select pg_temp.member('Soon', 1, true, false, 'normal', 'shepherd_annual');
select pg_temp.member('Canceled', 6.5, false, false, 'normal', 'shepherd_annual');
select pg_temp.member('Unpaid', 6.5, true, true, 'normal', 'shepherd_annual');

select private.send_renewal_reminders();
select pg_temp.ok((select count(*) from net.sent) = 0, 'sends nothing without the Resend key');
insert into vault.decrypted_secrets values ('resend_events_key', 're_test');
select private.send_renewal_reminders();
select pg_temp.ok((select string_agg(body->'to'->>0, ',' order by id) from net.sent) = 'Monthly@example.com,Trial@example.com',
  'reminds only members renewing in 3 to 7 days who have not canceled, soonest first');
select pg_temp.ok((select body->>'subject' like 'Your free month of Shepherd ends on %' and body->>'text' like '%yearly membership then starts%'
  from net.sent where body->'to'->>0 = 'Trial@example.com'), 'free month wording');
select pg_temp.ok((select body->>'subject' like 'Your Shepherd membership renews on %' and body->>'text' like '%Your monthly Shepherd membership%'
  from net.sent where body->'to'->>0 = 'Monthly@example.com'), 'renewal wording');
select private.send_renewal_reminders();
select pg_temp.ok((select count(*) from net.sent) = 2, 'one email per renewal');

insert into net._http_response select id, 429 from net.sent where body->'to'->>0 = 'Trial@example.com';
select private.send_renewal_reminders();
select pg_temp.ok((select count(*) from net.sent) = 3, 'tries again after a refusal');
do $$ begin for i in 1..5 loop
  insert into net._http_response select max(id), 500 from net.sent;
  perform private.send_renewal_reminders();
end loop; end $$;
select pg_temp.ok((select count(*) from net.sent where body->'to'->>0 = 'Trial@example.com') = 3, 'gives up after 3 tries');

update private.renewal_reminders set created_at = created_at - interval '30 days';
update public.profiles set entitlement_expires_at = now() + interval '6 days' where first_name = 'Monthly';
select private.send_renewal_reminders();
select pg_temp.ok((select count(*) from net.sent where body->'to'->>0 = 'Monthly@example.com') = 2, 'reminds again the next month');

do $$ begin for i in 1..60 loop
  perform pg_temp.member('M' || i, 6, true, false, 'normal', 'shepherd_annual');
end loop; end $$;
select private.send_renewal_reminders();
select pg_temp.ok((select count(*) from private.renewal_reminders where not failed and created_at > now() - interval '24 hours') = 50,
  'at most 50 in 24 hours');

delete from auth.users;
select pg_temp.ok((select count(*) from private.renewal_reminders) = 0, 'forgets deleted accounts');
set role authenticated;
do $$ begin perform private.send_renewal_reminders(); raise exception 'FAIL  a member could call it';
exception when insufficient_privilege then raise notice 'PASS  members cannot send reminders'; end $$;
