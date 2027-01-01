-- Behaviour tests for the health data permissions (20261212205637, 20270101000000).
-- Run after the stub + every migration (on a fresh database, not after test_v1.sql).
\set ON_ERROR_STOP 1
\set QUIET 1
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

-- Start from version 1; the bump to 3 is tested below.
update public.app_settings set health_consent_version = 1;
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.ok(not public.has_health_consent(), 'no consent before granting');
select public.grant_health_consent(3, true);
select pg_temp.ok(public.has_health_consent(), 'consent active after granting');
select public.grant_health_consent(3, true);
select pg_temp.ok((select count(*) from public.health_data_consents) = 1, 'granting twice keeps one row');
select pg_temp.fails($$insert into public.health_data_consents (user_id, consent_version) values (auth.uid(), 1)$$,
                     'permission denied', 'members cannot insert consent rows directly');
select pg_temp.fails($$update public.health_data_consents set granted_at = now() - interval '1 year'$$,
                     'permission denied', 'members cannot backdate consent');
select pg_temp.ok(not public.has_health_consent('00000000-0000-0000-0000-0000000000a2'),
                  'a member cannot check someone else');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.ok((select count(*) from public.health_data_consents) = 0, 'members cannot see others'' consents');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

select public.withdraw_health_consent();
select pg_temp.ok(not public.has_health_consent(), 'withdrawal turns consent off');
select pg_temp.ok((select count(*) from public.health_data_consents where withdrawn_at is not null) = 1,
                  'withdrawal is kept on record');
select public.withdraw_health_consent();
select public.grant_health_consent(3, true);
select pg_temp.ok(public.has_health_consent(), 'consent can be given again');

select pg_temp.as_service();
select pg_temp.ok(public.has_health_consent('00000000-0000-0000-0000-0000000000a1'), 'service role can check a member');
select pg_temp.ok(not public.has_health_consent('00000000-0000-0000-0000-0000000000a2'), 'service role sees no consent for a2');
reset role;
update public.app_settings set health_consent_version = 3;
select pg_temp.as_service();
select pg_temp.ok(not public.has_health_consent('00000000-0000-0000-0000-0000000000a1'), 'new wording needs fresh consent');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.fails($$select public.grant_health_consent()$$, 'update_app', 'an old build cannot agree to the new wording');
select pg_temp.fails($$select public.grant_health_consent(p_version := 2)$$, 'update_app', 'nor can a version 2 build');
select pg_temp.fails($$select public.grant_health_consent(3, false)$$, 'update_app', 'collecting without sharing is not enough');
select pg_temp.ok(not public.has_health_consent(), 'still no consent after an old build tries');
select public.grant_health_consent(3, true);
select pg_temp.ok(public.has_health_consent(), 'renewed consent at version 3');
select pg_temp.ok((select count(*) from public.health_data_consents
                    where withdrawn_at is null and consent_version = 3 and sharing_granted_at is not null) = 1,
                  'old version closed, one active row that records both permissions');
reset role;
update public.health_data_consents set sharing_granted_at = null where withdrawn_at is null;
select pg_temp.as_service();
select pg_temp.ok(not public.has_health_consent('00000000-0000-0000-0000-0000000000a1'), 'Refuge stays off without the sharing permission');
