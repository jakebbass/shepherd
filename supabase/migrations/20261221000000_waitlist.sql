-- Launch waitlist for truthshepherd.com (site/src/components/Waitlist.astro).
-- The site calls join_waitlist() with the publishable key as `anon`. Nobody can read the list through the
-- Data API; export it from the dashboard (Table Editor > waitlist) or the SQL editor.

create table if not exists public.waitlist (
  email      text primary key check (char_length(email) <= 254 and email = lower(email)),
  created_at timestamptz not null default now(),
  source     text not null default 'site' check (char_length(source) <= 40)
);

alter table public.waitlist enable row level security;   -- no policies: no direct reads or writes
revoke all on public.waitlist from anon, authenticated;

create or replace function public.join_waitlist(p_email text, p_source text default 'site')
returns void
language plpgsql security definer set search_path = '' as $$
declare
  e text := lower(btrim(coalesce(p_email, '')));
begin
  if char_length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  -- Same answer whether or not the address was already there, so the list can't be probed.
  insert into public.waitlist (email, source)
  values (e, left(coalesce(nullif(btrim(p_source), ''), 'site'), 40))
  on conflict (email) do nothing;
end $$;

revoke execute on function public.join_waitlist(text, text) from public;
grant execute on function public.join_waitlist(text, text) to anon, authenticated;
