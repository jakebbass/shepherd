-- Behaviour tests for 20261218090000_membership.sql.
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

-- U1 subscriber, U2 lapsed (entitlement expired), U3 old app-side trial, U4 never paid.
insert into auth.users (id) select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,4) i;
update profiles set guidelines_version = 1, guidelines_accepted_at = now();
\set U1 '00000000-0000-0000-0000-000000000001'
\set U2 '00000000-0000-0000-0000-000000000002'
\set U3 '00000000-0000-0000-0000-000000000003'
\set U4 '00000000-0000-0000-0000-000000000004'

select pg_temp.ok((select bool_and(trial_ends_at is null) from profiles), 'new accounts get no app-side trial (the store gives the free month)');

update profiles set entitlement_active = true, entitlement_expires_at = now() + interval '30 days' where id = :'U1';
update profiles set entitlement_active = true, entitlement_expires_at = now() - interval '1 hour' where id = :'U2';
update profiles set trial_ends_at = now() + interval '10 days' where id = :'U3';

-- Founding cohort: not enforced, everyone has access.
select pg_temp.ok((select bool_and(has_membership(id)) from profiles), 'while not enforced everyone has access');

update app_settings set enforce_subscription = true;
select pg_temp.ok(has_membership(:'U1'), 'active entitlement has access');
select pg_temp.ok(not has_membership(:'U2'), 'entitlement past its expiry has no access, even if the flag is still on');
select pg_temp.ok(has_membership(:'U3'), 'an existing app-side trial still counts');
select pg_temp.ok(not has_membership(:'U4'), 'never paid has no access');

update profiles set entitlement_active = true, entitlement_expires_at = null where id = :'U4';
select pg_temp.ok(has_membership(:'U4'), 'an entitlement with no expiry (lifetime/promo) has access');
update profiles set entitlement_active = false where id = :'U4';

-- my_membership() for the app.
select pg_temp.as_user(:'U1');
select pg_temp.ok((select enforced and has_access and entitlement_active and not intercession_requires_membership
                   from my_membership()), 'my_membership shows an active member');
select pg_temp.ok(is_active_member(), 'is_active_member agrees');
select pg_temp.fails($$ select has_membership('00000000-0000-0000-0000-000000000002') $$, 'permission denied',
  'members cannot call has_membership for anyone');
select pg_temp.fails($$ update profiles set entitlement_active = true where id = auth.uid() $$, 'permission denied',
  'members cannot write their own entitlement');
reset role;
select pg_temp.as_user(:'U2');
select pg_temp.ok((select not has_access and not entitlement_active from my_membership()), 'my_membership shows a lapsed member');
select pg_temp.ok(not is_active_member(), 'lapsed is not an active member');
select pg_temp.ok((select count(*) from my_membership()) = 1, 'my_membership returns only my row');
reset role;

-- Refuge needs a membership.
select pg_temp.as_service();
select pg_temp.fails($$ select refuge_begin('00000000-0000-0000-0000-000000000002', 'text') $$, 'subscription_required',
  'Refuge refuses a lapsed member');
select pg_temp.ok(refuge_begin(:'U1', 'text') is not null, 'Refuge works for a member');

-- Wall posting needs a membership.
select pg_temp.fails($$ select * from create_wall_post('00000000-0000-0000-0000-000000000002', 'testimony', 'God is good to me',
  'anonymous', null, 'clear') $$, 'subscription_required', 'Wall posting refuses a lapsed member');
select pg_temp.ok((select status = 'live' from create_wall_post(:'U1', 'testimony', 'God is good to me', 'anonymous', null, 'clear')),
  'Wall posting works for a member');
reset role;

-- Asking intercessors needs a membership (existing check, now with expiry).
insert into prayer_requests (id, requester_id, input_mode, burden_text, status)
values ('aaaaaaaa-0000-0000-0000-000000000002', :'U2', 'text', 'burden', 'delivered');
select pg_temp.as_user(:'U2');
select pg_temp.fails($$ select request_intercessors('aaaaaaaa-0000-0000-0000-000000000002', 'Please pray for me') $$,
  'subscription_required', 'asking intercessors refuses a lapsed member');
-- Praying for others stays free (Jake, 2026-12-18).
update profiles set is_available_to_pray = true where id = auth.uid();
select pg_temp.ok((select is_available_to_pray from profiles where id = auth.uid()),
  'a lapsed member can still join the intercessor pool');
reset role;

-- If intercession ever needs a membership: the switch is refused and lapsed members are swept out.
update app_settings set intercession_requires_membership = true;
select pg_temp.as_service();
select pg_temp.ok(remove_lapsed_intercessors() = 1, 'the sweep takes lapsed members out of the pool');
reset role;
select pg_temp.as_user(:'U2');
select pg_temp.fails($$ update profiles set is_available_to_pray = true where id = auth.uid() $$, 'subscription_required',
  'a lapsed member cannot turn Available to Pray on');
reset role;
select pg_temp.as_user(:'U1');
update profiles set is_available_to_pray = true where id = auth.uid();
select pg_temp.ok((select is_available_to_pray from profiles where id = auth.uid()), 'a member can');
reset role;
update app_settings set intercession_requires_membership = false;
select pg_temp.as_service();
select pg_temp.ok(remove_lapsed_intercessors() = 0, 'the sweep does nothing while praying is free');
reset role;

\echo 'test_membership: all checks passed'
