-- =============================================================================
-- Shepherd: topics on Wall posts ("Overcoming Lust", "Learning to Forgive", ...)
--
-- Asked for by Jake 2026-12-18 so members struggling in one area can find
-- testimonies from people who have walked through it.
--
-- Topics reuse the existing `struggles` list that Refuge already tags prayer
-- requests with, so one list serves both. That lets the app later say "Read
-- testimonies from others who overcame this" after a Refuge prayer about the
-- same struggle.
--
--   struggles.wall_label   the name members see on the Wall ("Overcoming Lust")
--   struggles.on_wall      whether members can pick it when posting
--   struggles.sort_order   order in the picker and filter chips
--   wall_posts.struggle_slug  the post's topic (null = no topic / "Other")
--
-- GUESS: one topic per post, optional on the server. The app asks for it on
-- Testimony and Answered Prayer posts and lets members skip it.
-- GUESS: the starter list below beyond Jake's four examples (Overcoming Lust,
-- Learning to Forgive, Being Patient, Building Faith). Add or rename topics by
-- editing rows in `struggles`; no app release or migration needed.
-- =============================================================================

alter table public.struggles
  add column wall_label text check (wall_label is null or char_length(wall_label) between 1 and 40),
  add column on_wall    boolean not null default false,
  add column sort_order int     not null default 100,
  add constraint struggles_on_wall_has_label check (not on_wall or wall_label is not null);

insert into public.struggles (slug, label, wall_label, on_wall, sort_order) values
  ('lust',              'Lust',                 'Overcoming Lust',                 true,  10),
  ('unforgiveness',     'Unforgiveness',        'Learning to Forgive',             true,  20),
  ('impatience',        'Impatience',           'Being Patient',                   true,  30),
  ('doubt',             'Doubt',                'Building Faith',                  true,  40),
  ('addiction',         'Addiction',            'Breaking Addiction',              true,  50),
  ('anxiety',           'Anxiety',              'Overcoming Anxiety',              true,  60),
  ('fear',              'Fear',                 'Overcoming Fear',                 true,  70),
  ('anger',             'Anger',                'Controlling Anger',               true,  80),
  ('pride',             'Pride',                'Walking in Humility',             true,  90),
  ('grief',             'Grief',                'Healing from Grief',              true, 100),
  ('loneliness',        'Loneliness',           'Overcoming Loneliness',           true, 110),
  ('marriage_family',   'Marriage and family',  'Marriage and Family',             true, 120),
  ('provision',         'Money and provision',  'Trusting God''s Provision',       true, 130),
  ('sickness',          'Sickness',             'Trusting God in Sickness',        true, 140),
  ('identity',          'Identity',             'Finding Identity in Christ',      true, 150),
  ('spiritual_warfare', 'Spiritual warfare',    'Standing Firm',                   true, 160)
on conflict (slug) do update
  set wall_label = excluded.wall_label, on_wall = excluded.on_wall, sort_order = excluded.sort_order;

alter table public.wall_posts
  add column struggle_slug text references public.struggles (slug) on update cascade on delete set null;

create index wall_posts_topic_feed_idx on public.wall_posts (struggle_slug, published_at desc)
  where status = 'live' and struggle_slug is not null;

-- Picker and filter chips. Members already read `struggles` directly; this
-- just returns the Wall view in order.
create function public.get_wall_topics()
returns table (slug text, label text)
language sql stable security definer set search_path = '' as $$
  select s.slug, s.wall_label from public.struggles s
  where s.on_wall and auth.uid() is not null
  order by s.sort_order, s.wall_label
$$;

-- Feed: same rules as before, plus an optional topic filter and the topic on
-- each post. Return type changes, so drop and recreate.
drop function public.get_wall_feed(public.wall_category, timestamptz, int);
create function public.get_wall_feed(
  p_category public.wall_category default null,
  p_before   timestamptz default null,
  p_limit    int default 20,
  p_topic    text default null
) returns table (
  id uuid, author_label text, category public.wall_category, body text,
  amen_count int, published_at timestamptz, amened_by_me boolean, is_mine boolean,
  topic_slug text, topic_label text
)
language sql stable security definer set search_path = '' as $$
  select w.id, w.author_label, w.category, w.body, w.amen_count, w.published_at,
         exists (select 1 from public.amens a where a.post_id = w.id and a.user_id = auth.uid()),
         coalesce(w.author_id = auth.uid(), false),
         w.struggle_slug, s.wall_label
  from public.wall_posts w
  left join public.struggles s on s.slug = w.struggle_slug
  where w.status = 'live'
    and auth.uid() is not null
    and (p_category is null or w.category = p_category)
    and (p_topic is null or w.struggle_slug = p_topic)
    and (p_before is null or w.published_at < p_before)
    and not private.is_blocked_between(auth.uid(), w.author_id)
    and not exists (select 1 from public.post_hides h where h.user_id = auth.uid() and h.post_id = w.id)
  order by w.published_at desc
  limit least(greatest(p_limit, 1), 50)
$$;

-- Posting: new optional topic. Must be one members can pick (on_wall).
drop function public.create_wall_post(uuid, public.wall_category, text, public.author_display,
                                      uuid, public.filter_verdict, jsonb);
create function public.create_wall_post(
  p_author_id uuid, p_category public.wall_category, p_body text,
  p_display_mode public.author_display, p_source_request_id uuid,
  p_verdict public.filter_verdict, p_filter_result jsonb default null,
  p_topic text default null
) returns table (post_id uuid, status public.wall_post_status)
language plpgsql security definer set search_path = '' as $$
declare r public.wall_posts;
begin
  if p_topic is not null and not exists (select 1 from public.struggles where slug = p_topic and on_wall) then
    raise exception 'wall_unknown_topic' using errcode = '22023',
      detail = 'Pick one of the topics in get_wall_topics(), or none.';
  end if;
  insert into public.wall_posts (author_id, category, body, display_mode, source_request_id, status,
                                 filter_result, struggle_slug)
  values (p_author_id, p_category, p_body, coalesce(p_display_mode, 'anonymous'), p_source_request_id,
          case when p_verdict = 'clear' then 'live' else 'pending_review' end::public.wall_post_status,
          p_filter_result, p_topic)
  returning * into r;
  if r.status = 'pending_review' then
    insert into public.reports (source, wall_post_id, reason)
    values ('auto_filter', r.id, case when p_verdict = 'self_harm' then 'danger' end::public.report_reason);
  end if;
  return query select r.id, r.status;
end $$;

-- Authors can fix the topic on their own post (e.g. picked the wrong one).
create function public.set_my_wall_post_topic(p_post_id uuid, p_topic text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_topic is not null and not exists (select 1 from public.struggles where slug = p_topic and on_wall) then
    raise exception 'wall_unknown_topic' using errcode = '22023';
  end if;
  update public.wall_posts set struggle_slug = p_topic
  where id = p_post_id and author_id = auth.uid() and status in ('live', 'pending_review', 'hidden');
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
end $$;

-- Grants: recreated functions start fresh, so lock them down again.
revoke execute on function
  public.get_wall_topics(),
  public.get_wall_feed(public.wall_category, timestamptz, int, text),
  public.create_wall_post(uuid, public.wall_category, text, public.author_display,
                          uuid, public.filter_verdict, jsonb, text),
  public.set_my_wall_post_topic(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.get_wall_topics(),
  public.get_wall_feed(public.wall_category, timestamptz, int, text),
  public.set_my_wall_post_topic(uuid, text)
to authenticated;
-- create_wall_post stays service role only (wall-post Edge Function).
