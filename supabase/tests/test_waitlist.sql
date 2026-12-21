-- Behaviour tests for 20261221000000_waitlist.sql.
-- Run on a fresh database after the stub and every migration in order.
\set ON_ERROR_STOP 1
\set QUIET 1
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

set role anon;
select public.join_waitlist('  Friend@Example.com ');
select public.join_waitlist('friend@example.com');   -- again: no error, no duplicate
select pg_temp.fails($$select public.join_waitlist('not an email')$$, 'invalid_email', 'rejects a malformed address');
select pg_temp.fails($$select public.join_waitlist(repeat('a', 250) || '@x.co')$$, 'invalid_email', 'rejects an over-long address');
select pg_temp.fails($$select count(*) from public.waitlist$$, 'permission denied', 'anon cannot read the list');
select pg_temp.fails($$insert into public.waitlist (email) values ('x@y.co')$$, 'permission denied', 'anon cannot insert directly');

set role authenticated;
select pg_temp.fails($$select count(*) from public.waitlist$$, 'permission denied', 'members cannot read the list');

reset role;
select pg_temp.ok((select count(*) from public.waitlist) = 1, 'one row, stored lower-case and trimmed');
select pg_temp.ok((select email from public.waitlist) = 'friend@example.com', 'address normalised');
