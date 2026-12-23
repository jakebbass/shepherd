-- Behaviour tests for the Wall's starter Scriptures (20261223000000_wall_scriptures.sql).
-- Run on a fresh scratch DB after the stub + all migrations.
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

insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001');

select pg_temp.ok((select min(n) from (select count(w.id) n from struggles s left join wall_scriptures w
  on w.struggle_slug = s.slug where s.on_wall group by s.slug) x) >= 15, 'every Wall subject has at least 15 passages');
select pg_temp.ok(not exists (select 1 from wall_scriptures a join wall_scriptures b using (struggle_slug, book_order, chapter)
  where a.id < b.id and a.verse_start <= b.verse_end and b.verse_start <= a.verse_end), 'no subject shows the same verse twice');
select pg_temp.ok(not exists (select 1 from passage_struggles ps join scripture_passages p on p.id = ps.passage_id
  where not exists (select 1 from wall_scriptures w where w.struggle_slug = ps.struggle_slug and w.reference = p.reference)),
  'every passage Jake approved for Refuge is under its subject');
select pg_temp.ok((select count(*) from scripture_passages) = 95, 'the Refuge library is unchanged');

select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.ok((select count(*) = 20 and bool_and(topic_label = 'Overcoming Lust') from get_wall_scriptures('lust')),
  'a subject returns only its own verses');
select pg_temp.ok((select reference from get_wall_scriptures('anxiety') limit 1) = 'Philippians 4:6-7', 'best match comes first');
select pg_temp.ok((select reference from get_wall_scriptures() limit 1) = 'Philippians 4:6-7', 'the mixed list opens with anxiety');
select pg_temp.ok((select count(distinct topic_slug) from get_wall_scriptures()) >= 12, 'the mixed list takes turns between subjects');
create temp table pages as
  select g, v.* from generate_series(0, 340, 20) g, lateral get_wall_scriptures(null, 20, g) v;
select pg_temp.ok((select count(*) = count(distinct reference) from pages), 'paging the mixed list never repeats a passage');
select pg_temp.fails('select * from wall_scriptures', 'permission denied', 'members cannot read the table directly');
select pg_temp.ok((select count(*) from get_wall_feed()) = 0, 'verses are not posts: the member feed stays empty');
reset role;
select pg_temp.ok((select count(distinct reference) from wall_scriptures) = (select count(*) from pages),
  'paging the mixed list reaches every passage');

update wall_scriptures set is_active = false where reference = 'Philippians 4:6-7';
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.ok(not exists (select 1 from get_wall_scriptures('anxiety', 50) where reference = 'Philippians 4:6-7'),
  'a passage taken down disappears');
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.ok((select count(*) from get_wall_scriptures('lust')) = 0, 'signed-out callers get nothing');
