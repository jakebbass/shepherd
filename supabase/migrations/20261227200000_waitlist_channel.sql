-- Where each waitlist sign-up came from, who offered to pray for others, and who agreed to regular updates.
--
-- The site reads the channel from its own tagged links (truthshepherd.com/?from=instagram) or, without a tag,
-- the site that linked here. `source` keeps its job of deciding who gets the email sequence.
-- Works with the old form too: the new arguments all have defaults.

alter table public.waitlist
  add column channel       text check (char_length(channel) <= 40),
  add column wants_to_pray boolean not null default false,
  add column updates_ok    boolean not null default false;  -- joined under wording that promises regular updates

drop function public.join_waitlist(text, text);

create function public.join_waitlist(
  p_email   text,
  p_source  text default 'site',
  p_channel text default null,
  p_pray    boolean default false,
  p_updates boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e text := lower(btrim(coalesce(p_email, '')));
begin
  if char_length(e) > 254 or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;
  -- Same answer whether or not the address was already there, so the list can't be probed.
  -- Someone already on the list can come back to offer prayer; nothing else about them changes.
  insert into public.waitlist as w (email, source, channel, wants_to_pray, updates_ok)
  values (e, left(coalesce(nullif(btrim(p_source), ''), 'site'), 40),
          nullif(left(regexp_replace(lower(coalesce(p_channel, '')), '[^a-z0-9._-]', '', 'g'), 40), ''),
          coalesce(p_pray, false), coalesce(p_updates, false))
  on conflict (email) do update set wants_to_pray = true
    where excluded.wants_to_pray and not w.wants_to_pray;
end $$;

revoke execute on function public.join_waitlist(text, text, text, boolean, boolean) from public;
grant execute on function public.join_waitlist(text, text, text, boolean, boolean) to anon, authenticated;
