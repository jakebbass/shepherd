-- =============================================================================
-- Shepherd V1 schema
-- Supabase migration: supabase/migrations/20261212000000_v1_schema.sql
-- Stack: Expo (React Native), Supabase Auth (Apple, Google, email OTP),
-- Expo push (FCM/APNs), Claude Haiku 5.5 for prayer generation.
--
-- Design rule used everywhere below:
--   * Raw tables are readable only by their owner (plus moderators).
--   * Anything one member sees about another member (the Wall feed, an
--     intercessor's view of a request, a requester's ping tracker) comes
--     through a SECURITY DEFINER function that returns only safe columns.
--     That is how requester and author anonymity is enforced by the server,
--     not by the app.
--   * Clients never write counters, statuses or labels. Triggers and RPCs do.
--
-- Lines marked  -- GUESS:  are assumptions not settled in the planning docs.
-- =============================================================================

create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.member_role       as enum ('member', 'moderator', 'admin');
create type public.member_status     as enum ('active', 'banned');
create type public.input_mode        as enum ('voice', 'text');
create type public.request_status    as enum (
  'delivered',   -- scripture + prayer shown, intercessors not asked
  'pinging',     -- batches going out
  'covered',     -- enough intercessors accepted, closed to new accepts
  'unanswered',  -- ran out of batches / intercessors
  'cancelled'    -- requester stopped it
);
create type public.ping_status       as enum (
  'pinged',      -- waiting on this intercessor
  'accepted',    -- "I Will Pray"
  'prayed',      -- "I Have Prayed"
  'passed',      -- intercessor tapped Pass
  'expired',     -- 3 minutes ran out
  'closed'       -- request got covered by others before this one answered
);
create type public.wall_category     as enum ('testimony', 'scripture', 'answered_prayer');
-- GUESS: Screen 3 says "Share to Wall as Testimony/Request" but the Wall filters
-- only list Testimony / Scripture / Answered Prayer. No 'prayer_request' category yet.
create type public.wall_post_status  as enum (
  'pending_review', -- held by the pre-post check; only the author and moderators see it
  'live',
  'hidden',         -- hidden for everyone by reports, waiting on a moderator
  'removed',        -- moderator removed it
  'deleted'         -- author deleted it
);
create type public.filter_verdict    as enum ('clear', 'review', 'self_harm');
create type public.author_display    as enum ('anonymous', 'first_name');
-- Same list as the report sheet (moderation spec S2), in order.
create type public.report_reason     as enum (
  'hurtful',        -- Hurtful, hateful or bullying
  'sexual',         -- Sexual or inappropriate            (1 report hides for everyone)
  'threat',         -- Threat or violence                  (1 report hides for everyone)
  'spam',           -- Spam, selling or links
  'danger',         -- Someone may be in danger            (care, never a strike)
  'false_teaching', -- "Not backed by Scripture"           (removal is never a strike)
  'other'           -- Something else
);
create type public.report_status     as enum ('open', 'actioned', 'dismissed');
create type public.report_source     as enum ('member', 'auto_filter', 'block_signal');
create type public.moderation_action as enum ('keep', 'remove', 'remove_and_pause', 'ban');
create type public.notice_kind       as enum ('post_approved', 'post_removed', 'posting_paused', 'banned');

-- -----------------------------------------------------------------------------
-- Settings (one row). Tunables live here so they can change without a migration.
-- -----------------------------------------------------------------------------
create table public.app_settings (
  id                        boolean primary key default true check (id),
  wall_posts_per_window     int  not null default 2,
  wall_post_window          interval not null default interval '24 hours',   -- rolling, not calendar day (decided)
  wall_post_max_words       int  not null default 300,
  ping_batch_min            int  not null default 3,
  ping_batch_max            int  not null default 5,
  ping_window               interval not null default interval '3 minutes',
  ping_accepts_to_close     int  not null default 2,                        -- closes at once at 2; 1 is enough once the window ends (decided)
  ping_max_batches          int  not null default 5,                        -- give up after 5 rollovers (~15 min)
  intercessor_requests_per_day int not null default 3,                     -- GUESS: anti-abuse cap on pinging
  sword_uses_per_day        int  not null default 20,                       -- GUESS: AI cost guard
  auto_hide_report_count    int  not null default 3,                        -- decided: 3 distinct members (or 1 threat/sexual)
  max_pending_posts         int  not null default 3,                        -- GUESS: held posts don't count toward the cap, so cap these instead
  strike_window             interval not null default interval '12 months', -- decided
  posting_pause             interval not null default interval '7 days',    -- decided
  block_signal_count        int  not null default 2,                        -- GUESS (spec): 2 blocks of one author in 7 days -> queue
  guidelines_version        int  not null default 1,
  enforce_subscription      boolean not null default false                 -- off for the founding cohort beta
);
insert into public.app_settings default values;

-- -----------------------------------------------------------------------------
-- Profiles (1:1 with auth.users). Email stays in auth.users only.
-- -----------------------------------------------------------------------------
create table public.profiles (
  id                     uuid primary key references auth.users (id) on delete cascade,
  first_name             text check (char_length(first_name) between 1 and 40),
  last_initial           text check (last_initial ~ '^[A-Za-z]$'),
  show_name_on_wall      boolean not null default false,   -- default label is "A brother or sister in Christ"
  is_available_to_pray   boolean not null default false,
  available_since        timestamptz,
  last_pinged_at         timestamptz,
  notify_pings           boolean not null default true,
  notify_amens           boolean not null default true,
  notify_wall            boolean not null default false,
  role                   public.member_role   not null default 'member',
  status                 public.member_status not null default 'active',
  banned_at              timestamptz,
  posting_paused_until   timestamptz,
  guidelines_accepted_at timestamptz,
  guidelines_version     int,
  keep_wall_posts_on_delete boolean not null default false, -- account deletion choice; default removes posts
  -- Written only by the RevenueCat webhook (service role).
  entitlement_active     boolean not null default false,
  entitlement_expires_at timestamptz,
  trial_ends_at          timestamptz default (now() + interval '1 month'),
  terms_accepted_at      timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index profiles_available_idx on public.profiles (last_pinged_at nulls first)
  where is_available_to_pray and status = 'active';

-- Expo push tokens (Expo push service -> FCM/APNs). One row per device.
-- The `send-ping-push` Edge Function, fired by a Database Webhook on
-- pings INSERT, looks these up with the service role.
create table public.push_tokens (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  expo_token   text not null unique check (expo_token ~ '^Expo(nent)?PushToken\[.+\]$'),
  platform     text not null check (platform in ('ios', 'android')),
  device_name  text check (char_length(device_name) <= 100),
  last_seen_at timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);

-- -----------------------------------------------------------------------------
-- Scripture library (WEB) + struggle taxonomy + vector search
-- -----------------------------------------------------------------------------
create table public.bible_verses (           -- full WEB text, verbatim source of truth
  book_order smallint not null check (book_order between 1 and 66),
  book       text     not null,
  chapter    smallint not null,
  verse      smallint not null,
  text       text     not null,
  primary key (book_order, chapter, verse)
);

create table public.struggles (               -- anxiety, fear, grief, spiritual_warfare, identity, ...
  slug  text primary key check (slug ~ '^[a-z_]+$'),
  label text not null
);

-- Human-vetted passages (1+ consecutive verses). Only these are ever matched.
create table public.scripture_passages (
  id           bigint generated always as identity primary key,
  book_order   smallint not null,
  chapter      smallint not null,
  verse_start  smallint not null,
  verse_end    smallint not null,
  reference    text not null,                 -- "Philippians 4:6-7"
  content      text not null,                 -- verbatim WEB text of the range
  embedding    extensions.vector(1536),       -- text-embedding-3-small
  is_active    boolean not null default false,-- true once vetted
  vetted_by    uuid references public.profiles (id) on delete set null,
  vetted_at    timestamptz,
  created_at   timestamptz not null default now(),
  check (verse_end >= verse_start),
  unique (book_order, chapter, verse_start, verse_end)
);
create index scripture_passages_embedding_idx on public.scripture_passages
  using hnsw (embedding extensions.vector_cosine_ops);

create table public.passage_struggles (
  passage_id    bigint references public.scripture_passages (id) on delete cascade,
  struggle_slug text   references public.struggles (slug) on delete cascade,
  primary key (passage_id, struggle_slug)
);

-- -----------------------------------------------------------------------------
-- Sword requests (named prayer_requests per the development plan)
-- Created by the `sword` Edge Function with the service role after
-- transcription, crisis check, retrieval and generation.
-- -----------------------------------------------------------------------------
create table public.prayer_requests (
  id               uuid primary key default gen_random_uuid(),
  requester_id     uuid not null references public.profiles (id) on delete cascade,
  input_mode       public.input_mode not null,
  audio_path       text,                    -- storage path; GUESS: deleted right after transcription
  burden_text      text not null check (char_length(burden_text) <= 5000), -- transcript/typed; never shown to intercessors
  crisis_flag      boolean not null default false,
  struggle_slug    text references public.struggles (slug),
  prayer_text      text,                    -- generated prayer (<150 words)
  model            text,                    -- e.g. 'claude-haiku-5-5', for audits
  -- What intercessors see. AI drafts it, requester approves/edits before pinging.
  share_summary    text check (char_length(share_summary) <= 280),
  summary_approved_at timestamptz,
  status           public.request_status not null default 'delivered',
  batch_count      int not null default 0,
  current_batch_expires_at timestamptz,
  accepted_count   int not null default 0,   -- denormalised so the requester's
  prayed_count     int not null default 0,   -- tracker can use Realtime on this row
  pinging_started_at timestamptz,
  closed_at        timestamptz,
  created_at       timestamptz not null default now()
);
create index prayer_requests_requester_idx on public.prayer_requests (requester_id, created_at desc);
create index prayer_requests_pinging_idx   on public.prayer_requests (current_batch_expires_at)
  where status = 'pinging';

create table public.prayer_request_scriptures (
  request_id uuid   references public.prayer_requests (id) on delete cascade,
  passage_id bigint references public.scripture_passages (id),
  rank       smallint not null,
  similarity real,
  primary key (request_id, passage_id)
);

-- -----------------------------------------------------------------------------
-- Pings: one row per intercessor per request. intercessor never sees
-- requester_id; requester never sees intercessor_id.
-- -----------------------------------------------------------------------------
create table public.pings (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references public.prayer_requests (id) on delete cascade,
  intercessor_id uuid not null references public.profiles (id) on delete cascade,
  batch_no       int  not null,
  status         public.ping_status not null default 'pinged',
  pinged_at      timestamptz not null default now(),
  expires_at     timestamptz not null,
  responded_at   timestamptz,
  prayed_at      timestamptz,
  unique (request_id, intercessor_id)            -- nobody is pinged twice for one request
);
create index pings_intercessor_idx on public.pings (intercessor_id, pinged_at desc);
create index pings_request_idx     on public.pings (request_id, status);

-- -----------------------------------------------------------------------------
-- Saved prayers ("Amen / Save to My Prayers"). Snapshot, so it survives the
-- request being deleted.
-- -----------------------------------------------------------------------------
create table public.saved_prayers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  request_id  uuid references public.prayer_requests (id) on delete set null,
  prayer_text text not null,
  scriptures  jsonb not null default '[]',   -- [{reference, content}]
  note        text check (char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  unique (user_id, request_id)
);

-- -----------------------------------------------------------------------------
-- The Wall
-- -----------------------------------------------------------------------------
create table public.wall_posts (
  id                uuid primary key default gen_random_uuid(),
  -- Null only when the author deleted their account and chose to keep posts.
  author_id         uuid references public.profiles (id) on delete set null,
  display_mode      public.author_display not null default 'anonymous',
  author_label      text not null,       -- snapshot set by trigger, e.g. "Sarah M."
  category          public.wall_category not null,
  body              text not null check (char_length(body) between 1 and 2400),
  source_request_id uuid references public.prayer_requests (id) on delete set null,
  amen_count        int  not null default 0,
  status            public.wall_post_status not null default 'live',
  filter_result     jsonb,               -- what the pre-post check said, for moderators
  published_at      timestamptz,         -- when it went live; the posting cap counts this
  removed_reason    public.report_reason,
  removed_at        timestamptz,
  created_at        timestamptz not null default now()
);
create index wall_posts_feed_idx   on public.wall_posts (published_at desc) where status = 'live';
create index wall_posts_author_idx on public.wall_posts (author_id, created_at desc);

create table public.amens (
  post_id    uuid references public.wall_posts (id) on delete cascade,
  user_id    uuid references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)        -- one Amen per member per post
);
create index amens_user_idx on public.amens (user_id);

-- -----------------------------------------------------------------------------
-- Safety: reports, reporter-only hides, blocks, moderation log, notices
-- (moderation spec: https://claude.ai/artifact/241nqvLvRjVjc4kQrcK87Y)
-- -----------------------------------------------------------------------------
create table public.reports (
  id           uuid primary key default gen_random_uuid(),
  source       public.report_source not null default 'member',
  reporter_id  uuid references public.profiles (id) on delete cascade, -- null for automatic items
  wall_post_id uuid references public.wall_posts (id) on delete cascade,
  ping_id      uuid references public.pings (id) on delete cascade,  -- intercessor reporting an abusive request
  reason       public.report_reason,
  note         text check (char_length(note) <= 200),
  status       public.report_status not null default 'open',
  resolved_at  timestamptz,
  resolution   public.moderation_action,
  created_at   timestamptz not null default now(),
  check (num_nonnulls(wall_post_id, ping_id) = 1),
  check (source <> 'member' or (reporter_id is not null and reason is not null))
);
create unique index reports_one_per_post on public.reports (reporter_id, wall_post_id)
  where wall_post_id is not null and reporter_id is not null;
create unique index reports_one_per_ping on public.reports (reporter_id, ping_id)
  where ping_id is not null and reporter_id is not null;
create index reports_open_idx on public.reports (created_at) where status = 'open';

-- A post a member reported leaves their own feed at once.
create table public.post_hides (
  user_id    uuid references public.profiles (id) on delete cascade,
  post_id    uuid references public.wall_posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- Wall-only blocks (spec: pings are anonymous both ways, so no ping blocks).
-- Members block "the author of this post"; blocked_id is never readable by them.
create table public.blocks (
  id             uuid primary key default gen_random_uuid(),
  blocker_id     uuid not null references public.profiles (id) on delete cascade,
  blocked_id     uuid not null references public.profiles (id) on delete cascade,
  source_post_id uuid references public.wall_posts (id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_blocked_idx on public.blocks (blocked_id, created_at);

-- Audit log of every moderator decision. Strikes are counted from here.
create table public.moderation_actions (
  id             uuid primary key default gen_random_uuid(),
  moderator_id   uuid references public.profiles (id) on delete set null,
  post_id        uuid references public.wall_posts (id) on delete set null,
  ping_id        uuid references public.pings (id) on delete set null,
  target_user_id uuid references public.profiles (id) on delete set null,
  action         public.moderation_action not null,
  reason         public.report_reason,
  is_strike      boolean not null default false,
  outcome        text,                      -- 'notice' | 'paused' | 'banned' | 'kept' | 'approved'
  created_at     timestamptz not null default now()
);
create index moderation_actions_strikes_idx on public.moderation_actions (target_user_id, created_at)
  where is_strike;

-- Push reminders already sent to moderators per queue item (new / 12h / 20h).
create table public.moderation_reminders (
  post_id uuid references public.wall_posts (id) on delete cascade,
  ping_id uuid references public.pings (id) on delete cascade,
  stage   text not null check (stage in ('new', '12h', '20h')),
  sent_at timestamptz not null default now(),
  unique nulls not distinct (post_id, ping_id, stage)
);

-- In-app notice cards for authors (decided: no push).
create table public.member_notices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       public.notice_kind not null,
  reason     public.report_reason,
  post_id    uuid references public.wall_posts (id) on delete set null,
  until_at   timestamptz,                 -- end of a posting pause
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index member_notices_unread_idx on public.member_notices (user_id) where read_at is null;

-- =============================================================================
-- Helper functions
-- =============================================================================
create function public.settings() returns public.app_settings
language sql stable security definer set search_path = '' as
$$ select * from public.app_settings limit 1 $$;

create function public.is_moderator() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.profiles
                  where id = auth.uid() and role in ('moderator','admin') and status = 'active') $$;

create function public.is_active_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.status = 'active'
                    and ( not (select enforce_subscription from public.app_settings)
                          or p.entitlement_active
                          or p.trial_ends_at > now() )) $$;

create function public.is_blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.blocks
                  where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)) $$;

-- Policies run with the caller's RLS, and members can't read others' raw
-- wall_posts, so post visibility checks go through this definer helper.
create function public.can_see_post(p_post_id uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.wall_posts w
                  where w.id = p_post_id and w.status = 'live'
                    and not public.is_blocked_between(auth.uid(), w.author_id)) $$;

-- =============================================================================
-- Triggers
-- =============================================================================

-- New auth user -> profile row
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.touch_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.is_available_to_pray and not old.is_available_to_pray then
    new.available_since := now();
  elsif not new.is_available_to_pray then
    new.available_since := null;
  end if;
  return new;
end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_profile();

-- Wall post: enforce posting rights, the posting cap, word limit and author
-- label on the server, whoever inserts the row.
create function public.before_wall_post_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s        public.app_settings := public.settings();
  recent   int;
  pending  int;
  oldest   timestamptz;
  prof     public.profiles;
  words    int;
begin
  -- Triggers fire before RLS checks; stop spoofed author_ids here so the
  -- errors below can't reveal another member's posting activity.
  if auth.uid() is not null and new.author_id is distinct from auth.uid() then
    raise exception 'new row violates row-level security policy for table "wall_posts"' using errcode = '42501';
  end if;
  select * into prof from public.profiles where id = new.author_id;
  if prof.id is null or prof.status <> 'active' then
    raise exception 'account_not_active' using errcode = 'P0001';
  end if;
  if prof.posting_paused_until > now() then
    raise exception 'posting_paused' using errcode = 'P0001',
      hint = to_char(prof.posting_paused_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  end if;
  if coalesce(prof.guidelines_version, 0) < s.guidelines_version then
    raise exception 'guidelines_required' using errcode = 'P0001';
  end if;
  if new.status not in ('live', 'pending_review') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;

  -- Serialise posts per author so two quick taps can't both slip under the cap.
  perform pg_advisory_xact_lock(hashtextextended('wall_post:' || new.author_id::text, 0));

  -- Counts every post that went live in the window, even if later deleted or
  -- removed, so delete-and-repost can't dodge the cap. Held posts don't count (spec guess).
  select count(*), min(published_at) into recent, oldest
  from public.wall_posts
  where author_id = new.author_id and published_at > now() - s.wall_post_window;
  if new.status = 'live' and recent >= s.wall_posts_per_window then
    raise exception 'wall_post_limit'
      using errcode = 'P0001',
            detail  = 'Members can post up to ' || s.wall_posts_per_window || ' times a day.',
            hint    = to_char((oldest + s.wall_post_window) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  end if;
  select count(*) into pending from public.wall_posts
  where author_id = new.author_id and status = 'pending_review';
  if new.status = 'pending_review' and pending >= s.max_pending_posts then
    raise exception 'too_many_pending' using errcode = 'P0001';
  end if;

  words := coalesce(array_length(regexp_split_to_array(btrim(new.body), '\s+'), 1), 0);
  if words > s.wall_post_max_words then
    raise exception 'wall_post_too_long' using errcode = 'P0001',
      detail = 'Posts can be up to ' || s.wall_post_max_words || ' words.';
  end if;

  if new.source_request_id is not null and not exists (
       select 1 from public.prayer_requests
       where id = new.source_request_id and requester_id = new.author_id) then
    raise exception 'Not your request' using errcode = '42501';
  end if;

  new.author_label := case
    when new.display_mode = 'first_name' and prof.first_name is not null
      then prof.first_name || coalesce(' ' || upper(prof.last_initial) || '.', '')
    else 'A brother or sister in Christ' end;
  new.amen_count   := 0;
  new.created_at   := now();
  new.published_at := case when new.status = 'live' then now() end;
  new.removed_at := null; new.removed_reason := null;
  return new;
end $$;
create trigger wall_posts_before_insert before insert on public.wall_posts
  for each row execute function public.before_wall_post_insert();

-- Amen counter
create function public.sync_amen_count() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.wall_posts set amen_count = amen_count + 1 where id = new.post_id;
  else
    update public.wall_posts set amen_count = greatest(amen_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $$;
create trigger amens_count after insert or delete on public.amens
  for each row execute function public.sync_amen_count();

-- Reports: hide for everyone at 3 distinct members, or 1 threat/sexual report.
create function public.after_report_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; severe boolean;
begin
  if new.wall_post_id is not null and new.source = 'member' then
    select count(distinct reporter_id), bool_or(reason in ('threat', 'sexual'))
      into n, severe
    from public.reports where wall_post_id = new.wall_post_id and status = 'open' and source = 'member';
    if n >= (public.settings()).auto_hide_report_count or severe then
      update public.wall_posts set status = 'hidden'
      where id = new.wall_post_id and status = 'live';
    end if;
  end if;
  return null;
end $$;
create trigger reports_after_insert after insert on public.reports
  for each row execute function public.after_report_insert();

-- Blocks: 2+ members blocking the same author within 7 days puts that
-- author's latest live post in the moderator queue (spec guess).
create function public.after_block_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; latest uuid;
begin
  select count(*) into n from public.blocks
  where blocked_id = new.blocked_id and created_at > now() - interval '7 days';
  if n >= (public.settings()).block_signal_count then
    select id into latest from public.wall_posts
    where author_id = new.blocked_id and status in ('live', 'hidden')
    order by created_at desc limit 1;
    if latest is not null and not exists (
         select 1 from public.reports where wall_post_id = latest and status = 'open' and source = 'block_signal') then
      insert into public.reports (source, wall_post_id) values ('block_signal', latest);
    end if;
  end if;
  return null;
end $$;
create trigger blocks_after_insert after insert on public.blocks
  for each row execute function public.after_block_insert();

-- Account deletion: by default remove the member's Wall posts; if they chose
-- to keep them, strip every link to them first (label, source request).
create function public.before_profile_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.keep_wall_posts_on_delete then
    update public.wall_posts
       set display_mode = 'anonymous', author_label = 'A brother or sister in Christ',
           source_request_id = null, author_id = null, filter_result = null
     where author_id = old.id and status = 'live';
  end if;
  delete from public.wall_posts where author_id = old.id;   -- everything not kept
  return old;
end $$;
create trigger profiles_before_delete before delete on public.profiles
  for each row execute function public.before_profile_delete();

-- =============================================================================
-- Scripture matching (called by the `sword` Edge Function)
-- =============================================================================
create function public.match_scriptures(
  query_embedding extensions.vector(1536),
  match_count     int  default 3,
  struggle        text default null
) returns table (id bigint, reference text, content text, similarity real)
language sql stable set search_path = '' as $$
  select p.id, p.reference, p.content,
         (1 - (p.embedding operator(extensions.<=>) query_embedding))::real as similarity
  from public.scripture_passages p
  where p.is_active and p.embedding is not null
    and (struggle is null or exists (select 1 from public.passage_struggles ps
                                     where ps.passage_id = p.id and ps.struggle_slug = struggle))
  order by p.embedding operator(extensions.<=>) query_embedding
  limit least(greatest(match_count, 1), 3)
$$;

-- Edge Function asks this before spending AI money.
create function public.sword_quota_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < (public.settings()).sword_uses_per_day
  from public.prayer_requests where requester_id = p_user and created_at > now() - interval '24 hours'
$$;

-- =============================================================================
-- Ping engine
-- =============================================================================

-- Picks a fresh batch of available intercessors and inserts pings.
-- A database webhook / trigger on pings INSERT calls the push Edge Function.
create function public.dispatch_ping_batch(p_request_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s     public.app_settings := public.settings();
  req   public.prayer_requests;
  n     int;
  want  int;
begin
  select * into req from public.prayer_requests where id = p_request_id for update;
  if req.status <> 'pinging' then return 0; end if;

  if req.batch_count >= s.ping_max_batches then
    update public.prayer_requests
       set status = case when accepted_count > 0 then 'covered' else 'unanswered' end::public.request_status,
           closed_at = now(), current_batch_expires_at = null
     where id = p_request_id;
    return 0;
  end if;

  want := s.ping_batch_min + floor(random() * (s.ping_batch_max - s.ping_batch_min + 1))::int;

  with candidates as (
    select p.id
    from public.profiles p
    where p.is_available_to_pray
      and p.status = 'active'
      and p.notify_pings
      and p.id <> req.requester_id
      and not exists (select 1 from public.pings x                      -- not already asked for this request
                      where x.request_id = p_request_id and x.intercessor_id = p.id)
      and not exists (select 1 from public.pings x                      -- GUESS: one open ping at a time per intercessor
                      where x.intercessor_id = p.id and x.status = 'pinged' and x.expires_at > now())
    order by p.last_pinged_at nulls first, random()                     -- spread load fairly
    limit want
  ), ins as (
    insert into public.pings (request_id, intercessor_id, batch_no, expires_at)
    select p_request_id, c.id, req.batch_count + 1, now() + s.ping_window from candidates c
    returning intercessor_id
  ), touched as (
    update public.profiles set last_pinged_at = now() where id in (select intercessor_id from ins)
    returning 1
  )
  select count(*) into n from touched;

  update public.prayer_requests
     set batch_count = batch_count + 1,
         current_batch_expires_at = now() + s.ping_window
   where id = p_request_id;
  return n;
end $$;

-- Requester taps "Ping Intercessors" after approving what intercessors will see.
create function public.request_intercessors(p_request_id uuid, p_share_summary text) returns int
language plpgsql security definer set search_path = '' as $$
declare req public.prayer_requests; used int;
begin
  select * into req from public.prayer_requests where id = p_request_id for update;
  if req.id is null or req.requester_id <> auth.uid() then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if not public.is_active_member() then
    raise exception 'subscription_required' using errcode = 'P0001';
  end if;
  if req.status <> 'delivered' then
    raise exception 'Already sent' using errcode = 'P0001';
  end if;
  -- Decided 2026-12-12: a crisis-flagged request gets the 911/988 resources
  -- only and is never sent to intercessors.
  if req.crisis_flag then
    raise exception 'crisis_hotline_only' using errcode = 'P0001';
  end if;
  if coalesce(btrim(p_share_summary), '') = '' or char_length(p_share_summary) > 280 then
    raise exception 'Summary must be 1-280 characters' using errcode = '22023';
  end if;

  select count(*) into used from public.prayer_requests
  where requester_id = auth.uid() and pinging_started_at > now() - interval '24 hours';
  if used >= (public.settings()).intercessor_requests_per_day then
    raise exception 'ping_limit' using errcode = 'P0001';
  end if;

  update public.prayer_requests
     set share_summary = btrim(p_share_summary), summary_approved_at = now(),
         status = 'pinging', pinging_started_at = now()
   where id = p_request_id;
  return public.dispatch_ping_batch(p_request_id);
end $$;

create function public.cancel_intercessor_request(p_request_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.prayer_requests set status = 'cancelled', closed_at = now(), current_batch_expires_at = null
  where id = p_request_id and requester_id = auth.uid() and status = 'pinging';
  update public.pings set status = 'closed', responded_at = now()
  where request_id = p_request_id and status = 'pinged'
    and exists (select 1 from public.prayer_requests where id = p_request_id and requester_id = auth.uid());
end $$;

-- "I Will Pray"
create function public.accept_ping(p_ping_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  pg  public.pings;
  req public.prayer_requests;
  s   public.app_settings := public.settings();
begin
  select * into pg from public.pings where id = p_ping_id and intercessor_id = auth.uid();
  if pg.id is null then raise exception 'Not found' using errcode = 'P0002'; end if;

  -- Lock the request so the accept counter can't overshoot when two people tap at once.
  select * into req from public.prayer_requests where id = pg.request_id for update;
  select * into pg  from public.pings where id = p_ping_id for update;

  if pg.status <> 'pinged' or pg.expires_at <= now()
     or req.status <> 'pinging' or req.accepted_count >= s.ping_accepts_to_close then
    return false;                                     -- app shows "Others are already praying"
  end if;

  update public.pings set status = 'accepted', responded_at = now() where id = p_ping_id;
  update public.prayer_requests set accepted_count = accepted_count + 1 where id = req.id
    returning * into req;

  if req.accepted_count >= s.ping_accepts_to_close then
    update public.prayer_requests set status = 'covered', closed_at = now(), current_batch_expires_at = null
     where id = req.id;
    update public.pings set status = 'closed', responded_at = now()
     where request_id = req.id and status = 'pinged';
  end if;
  return true;
end $$;

-- "Pass" (requester is never told)
create function public.pass_ping(p_ping_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.pings set status = 'passed', responded_at = now()
  where id = p_ping_id and intercessor_id = auth.uid() and status = 'pinged'
$$;

-- "I Have Prayed"
create function public.mark_prayed(p_ping_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  update public.pings set status = 'prayed', prayed_at = now()
  where id = p_ping_id and intercessor_id = auth.uid() and status = 'accepted'
  returning request_id into rid;
  if rid is not null then
    update public.prayer_requests set prayed_count = prayed_count + 1 where id = rid;
  end if;
end $$;

-- Runs every ~15s from pg_cron: expire stale pings and roll over.
create function public.rollover_pings() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  update public.pings set status = 'expired', responded_at = now()
  where status = 'pinged' and expires_at <= now();

  for r in
    select id, accepted_count from public.prayer_requests
    where status = 'pinging' and current_batch_expires_at <= now()
    for update skip locked
  loop
    if r.accepted_count > 0 then
      -- Decided 2026-12-12: one acceptance after the 3 minutes is enough.
      update public.prayer_requests set status = 'covered', closed_at = now(), current_batch_expires_at = null
      where id = r.id;
    else
      perform public.dispatch_ping_batch(r.id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- =============================================================================
-- Read models (the only way members see each other's content)
-- =============================================================================

-- Intercessor: my pings, with the approved summary and matched scripture.
-- Never returns requester_id, burden_text, or crisis_flag.
create function public.get_my_pings(p_include_closed boolean default false)
returns table (
  ping_id uuid, status public.ping_status, pinged_at timestamptz, expires_at timestamptz,
  share_summary text, struggle text, request_open boolean, scriptures jsonb
)
language sql stable security definer set search_path = '' as $$
  select pg.id, pg.status, pg.pinged_at, pg.expires_at,
         r.share_summary, st.label,
         r.status = 'pinging',
         case when pg.status in ('accepted','prayed') then
           coalesce((select jsonb_agg(jsonb_build_object('reference', sp.reference, 'content', sp.content)
                                      order by prs.rank)
                     from public.prayer_request_scriptures prs
                     join public.scripture_passages sp on sp.id = prs.passage_id
                     where prs.request_id = r.id), '[]'::jsonb)
         end
  from public.pings pg
  join public.prayer_requests r on r.id = pg.request_id
  left join public.struggles st on st.slug = r.struggle_slug
  where pg.intercessor_id = auth.uid()
    and (p_include_closed or pg.status in ('pinged','accepted'))
  order by pg.pinged_at desc
  limit 50
$$;

-- Wall feed: live posts only, minus the caller's blocks and reported posts.
-- Never returns author_id.
create function public.get_wall_feed(
  p_category public.wall_category default null,
  p_before   timestamptz default null,
  p_limit    int default 20
) returns table (
  id uuid, author_label text, category public.wall_category, body text,
  amen_count int, published_at timestamptz, amened_by_me boolean, is_mine boolean
)
language sql stable security definer set search_path = '' as $$
  select w.id, w.author_label, w.category, w.body, w.amen_count, w.published_at,
         exists (select 1 from public.amens a where a.post_id = w.id and a.user_id = auth.uid()),
         coalesce(w.author_id = auth.uid(), false)
  from public.wall_posts w
  where w.status = 'live'
    and auth.uid() is not null
    and (p_category is null or w.category = p_category)
    and (p_before is null or w.published_at < p_before)
    and not public.is_blocked_between(auth.uid(), w.author_id)
    and not exists (select 1 from public.post_hides h where h.user_id = auth.uid() and h.post_id = w.id)
  order by w.published_at desc
  limit least(greatest(p_limit, 1), 50)
$$;

-- For the "You can post again in 5 hours" banner, before the user types.
create function public.my_wall_quota()
returns table (posts_left int, next_post_at timestamptz, paused_until timestamptz)
language sql stable security definer set search_path = '' as $$
  with s as (select * from public.settings()),
  recent as (select published_at from public.wall_posts
             where author_id = auth.uid() and published_at > now() - (select wall_post_window from s))
  select greatest((select wall_posts_per_window from s) - (select count(*) from recent)::int, 0),
         case when (select count(*) from recent) >= (select wall_posts_per_window from s)
              then (select min(published_at) from recent) + (select wall_post_window from s) end,
         (select posting_paused_until from public.profiles where id = auth.uid() and posting_paused_until > now())
$$;

-- Called only by the `wall-post` Edge Function (service role) after it runs
-- the crisis check, the moderation endpoint and the word/link list.
-- A post that clearly breaks the rules is refused there and never stored.
create function public.create_wall_post(
  p_author_id uuid, p_category public.wall_category, p_body text,
  p_display_mode public.author_display, p_source_request_id uuid,
  p_verdict public.filter_verdict, p_filter_result jsonb default null
) returns table (post_id uuid, status public.wall_post_status)
language plpgsql security definer set search_path = '' as $$
declare r public.wall_posts;
begin
  insert into public.wall_posts (author_id, category, body, display_mode, source_request_id, status, filter_result)
  values (p_author_id, p_category, p_body, coalesce(p_display_mode, 'anonymous'), p_source_request_id,
          case when p_verdict = 'clear' then 'live' else 'pending_review' end::public.wall_post_status,
          p_filter_result)
  returning * into r;
  if r.status = 'pending_review' then
    insert into public.reports (source, wall_post_id, reason)
    values ('auto_filter', r.id, case when p_verdict = 'self_harm' then 'danger' end::public.report_reason);
  end if;
  return query select r.id, r.status;
end $$;

create function public.delete_my_wall_post(p_post_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.wall_posts set status = 'deleted'
  where id = p_post_id and author_id = auth.uid() and status in ('live', 'pending_review', 'hidden')
$$;

-- Report sheet (S2). Hides the post for the reporter at once; optional block.
create function public.report_post(p_post_id uuid, p_reason public.report_reason,
                                   p_note text default null, p_also_block boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare w public.wall_posts;
begin
  select * into w from public.wall_posts where id = p_post_id and status in ('live', 'hidden');
  if w.id is null or auth.uid() is null then raise exception 'Not found' using errcode = 'P0002'; end if;
  if w.author_id = auth.uid() then raise exception 'Cannot report your own post' using errcode = '22023'; end if;
  insert into public.reports (reporter_id, wall_post_id, reason, note)
  values (auth.uid(), p_post_id, p_reason, nullif(btrim(p_note), ''))
  on conflict do nothing;
  insert into public.post_hides (user_id, post_id) values (auth.uid(), p_post_id) on conflict do nothing;
  if p_also_block then perform public.block_author(p_post_id); end if;
end $$;

-- Intercessor reports an abusive prayer request (no block: pings stay anonymous both ways).
create function public.report_ping(p_ping_id uuid, p_reason public.report_reason, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.pings where id = p_ping_id and intercessor_id = auth.uid()) then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  insert into public.reports (reporter_id, ping_id, reason, note)
  values (auth.uid(), p_ping_id, p_reason, nullif(btrim(p_note), '')) on conflict do nothing;
  update public.pings set status = 'passed', responded_at = now() where id = p_ping_id and status = 'pinged';
end $$;

create function public.block_author(p_post_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare w public.wall_posts;
begin
  select * into w from public.wall_posts where id = p_post_id;
  if w.id is null or w.author_id is null or w.author_id = auth.uid() then return; end if;
  insert into public.blocks (blocker_id, blocked_id, source_post_id)
  values (auth.uid(), w.author_id, w.id) on conflict do nothing;
end $$;

-- Settings > Blocked authors (S5). Snippet comes from the post you blocked
-- from, or null ("A post you blocked from") once that post is gone.
create function public.my_blocked_authors()
returns table (block_id uuid, snippet text, blocked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id,
         case when w.status in ('live', 'hidden') then left(w.body, 60) end,
         b.created_at
  from public.blocks b left join public.wall_posts w on w.id = b.source_post_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc
$$;

create function public.unblock(p_block_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.blocks where id = p_block_id and blocker_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- Moderation (S8, Flow F). Moderators see the author's opted-in first name
-- only, never email or ids.
-- ---------------------------------------------------------------------------
create function public.author_history(p_user uuid)
returns table (past_removals int, open_reports int)
language sql stable security definer set search_path = '' as $$
  select (select count(*)::int from public.moderation_actions
          where target_user_id = p_user and action <> 'keep' and created_at > now() - (public.settings()).strike_window),
         (select count(*)::int from public.reports r
          left join public.wall_posts w on w.id = r.wall_post_id
          left join public.pings pg on pg.id = r.ping_id
          left join public.prayer_requests pr on pr.id = pg.request_id
          where r.status = 'open' and coalesce(w.author_id, pr.requester_id) = p_user)
$$;

create function public.get_moderation_queue()
returns table (
  item_kind text, post_id uuid, ping_id uuid, body text, category public.wall_category,
  post_status public.wall_post_status, author_name text, sources public.report_source[],
  reasons jsonb, notes text[], report_count int, first_flagged_at timestamptz,
  overdue boolean, past_removals int, author_open_reports int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_moderator() then raise exception 'Forbidden' using errcode = '42501'; end if;
  return query
  with items as (
    select r.wall_post_id, r.ping_id,
           array_agg(distinct r.source) as sources,
           array_remove(array_agg(r.note), null) as notes,
           (count(*) filter (where r.source = 'member'))::int as report_count,
           min(r.created_at) as first_flagged_at
    from public.reports r where r.status = 'open'
    group by r.wall_post_id, r.ping_id
  )
  select case when i.wall_post_id is not null then 'post' else 'ping' end,
         i.wall_post_id, i.ping_id,
         coalesce(w.body, pr.share_summary), w.category, w.status,
         -- First name only if the author opted in (on this post or in settings).
         -- Never email. Requesters stay anonymous even to moderators.
         case when w.id is not null and (w.display_mode = 'first_name' or au.show_name_on_wall)
              then au.first_name end,
         i.sources,
         (select jsonb_object_agg(x.reason, x.n) from (
             select r2.reason, count(*) as n from public.reports r2
             where r2.status = 'open' and r2.reason is not null
               and r2.wall_post_id is not distinct from i.wall_post_id
               and r2.ping_id is not distinct from i.ping_id
             group by r2.reason) x),
         i.notes, i.report_count, i.first_flagged_at,
         i.first_flagged_at < now() - interval '12 hours',
         h.past_removals, h.open_reports
  from items i
  left join public.wall_posts w       on w.id = i.wall_post_id
  left join public.pings pg           on pg.id = i.ping_id
  left join public.prayer_requests pr on pr.id = pg.request_id
  left join public.profiles au        on au.id = coalesce(w.author_id, pr.requester_id)
  left join lateral public.author_history(au.id) h on true
  where w.id is null or w.status <> 'deleted'
  order by i.first_flagged_at;
end $$;

-- Strike ladder (decided): removals in the last 12 months -> 1 notice,
-- 2 pause 7 days, 3 ban. Threat/sexual ban at once. "Not backed by
-- Scripture" and "Someone may be in danger" are never strikes.
create function public.apply_moderation(
  p_target uuid, p_action public.moderation_action, p_reason public.report_reason,
  p_post_id uuid, p_ping_id uuid
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s         public.app_settings := public.settings();
  strike    boolean := p_action <> 'keep' and coalesce(p_reason not in ('false_teaching', 'danger'), true);
  strikes   int;
  outcome   text := 'notice';
begin
  if p_target is not null and strike then
    select count(*) + 1 into strikes from public.moderation_actions
    where target_user_id = p_target and is_strike and created_at > now() - s.strike_window;
    outcome := case
      when p_action = 'ban' or p_reason in ('threat', 'sexual') or strikes >= 3 then 'banned'
      when p_action = 'remove_and_pause' or strikes = 2 then 'paused'
      else 'notice' end;
  elsif p_action = 'ban' then
    outcome := 'banned';
  elsif p_action = 'remove_and_pause' then
    outcome := 'paused';
  end if;

  insert into public.moderation_actions (moderator_id, post_id, ping_id, target_user_id, action, reason, is_strike, outcome)
  values (auth.uid(), p_post_id, p_ping_id, p_target, p_action, p_reason, strike, outcome);

  if p_target is null then return outcome; end if;

  if outcome = 'banned' then
    update public.profiles set status = 'banned', banned_at = now(), is_available_to_pray = false where id = p_target;
    update public.wall_posts set status = 'removed', removed_at = now(), removed_reason = coalesce(removed_reason, p_reason)
     where author_id = p_target and status in ('live', 'hidden', 'pending_review');
    insert into public.member_notices (user_id, kind, reason) values (p_target, 'banned', p_reason);
    -- The `moderation` Edge Function also signs the member out (auth admin API).
  elsif outcome = 'paused' then
    update public.profiles set posting_paused_until = greatest(coalesce(posting_paused_until, now()), now() + s.posting_pause)
     where id = p_target;
    insert into public.member_notices (user_id, kind, reason, post_id, until_at)
    values (p_target, 'posting_paused', p_reason, p_post_id, now() + s.posting_pause);
  else
    insert into public.member_notices (user_id, kind, reason, post_id) values (p_target, 'post_removed', p_reason, p_post_id);
  end if;
  return outcome;
end $$;

-- Moderator decision on a Wall post: keep (also approves a held post), remove,
-- remove_and_pause, ban. Closes every open report on the post.
create function public.moderate(p_post_id uuid, p_action public.moderation_action,
                                p_reason public.report_reason default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare w public.wall_posts; outcome text;
begin
  if not public.is_moderator() then raise exception 'Forbidden' using errcode = '42501'; end if;
  select * into w from public.wall_posts where id = p_post_id for update;
  if w.id is null or w.status = 'deleted' then raise exception 'Not found' using errcode = 'P0002'; end if;
  if p_action <> 'keep' and p_reason is null then
    raise exception 'A reason is required' using errcode = '22023';
  end if;

  if p_action = 'keep' then
    update public.wall_posts set status = 'live', published_at = coalesce(published_at, now())
     where id = p_post_id and status in ('pending_review', 'hidden', 'removed');
    insert into public.moderation_actions (moderator_id, post_id, target_user_id, action, reason, outcome)
    values (auth.uid(), p_post_id, w.author_id, 'keep', p_reason,
            case when w.status = 'pending_review' then 'approved' else 'kept' end);
    if w.status = 'pending_review' and w.author_id is not null then
      insert into public.member_notices (user_id, kind, post_id) values (w.author_id, 'post_approved', p_post_id);
    end if;
    outcome := 'kept';
  else
    update public.wall_posts set status = 'removed', removed_reason = p_reason, removed_at = now() where id = p_post_id;
    outcome := public.apply_moderation(w.author_id, p_action, p_reason, p_post_id, null);
  end if;

  update public.reports
     set status = case when p_action = 'keep' then 'dismissed' else 'actioned' end::public.report_status,
         resolved_at = now(), resolution = p_action
   where wall_post_id = p_post_id and status = 'open';
  return outcome;
end $$;

-- Moderator decision on a reported prayer request: keep (dismiss), remove
-- (cancel the request, counts on the strike ladder) or ban the requester.
create function public.moderate_ping_report(p_ping_id uuid, p_action public.moderation_action,
                                            p_reason public.report_reason default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare req public.prayer_requests; outcome text := 'kept';
begin
  if not public.is_moderator() then raise exception 'Forbidden' using errcode = '42501'; end if;
  select r.* into req from public.pings pg join public.prayer_requests r on r.id = pg.request_id where pg.id = p_ping_id;
  if req.id is null then raise exception 'Not found' using errcode = 'P0002'; end if;
  if p_action <> 'keep' then
    if p_reason is null then raise exception 'A reason is required' using errcode = '22023'; end if;
    update public.prayer_requests set status = 'cancelled', closed_at = now(), current_batch_expires_at = null
     where id = req.id and status in ('pinging', 'covered');
    update public.pings set status = 'closed', responded_at = now() where request_id = req.id and status in ('pinged', 'accepted');
    outcome := public.apply_moderation(req.requester_id, p_action, p_reason, null, p_ping_id);
  else
    insert into public.moderation_actions (moderator_id, ping_id, target_user_id, action, outcome)
    values (auth.uid(), p_ping_id, req.requester_id, 'keep', 'kept');
  end if;
  update public.reports
     set status = case when p_action = 'keep' then 'dismissed' else 'actioned' end::public.report_status,
         resolved_at = now(), resolution = p_action
   where ping_id in (select id from public.pings where request_id = req.id) and status = 'open';
  return outcome;
end $$;

-- Scheduled `moderation-reminders` Edge Function (service role) calls this each
-- minute and pushes moderators: new item, then 12h and 20h if still open.
create function public.claim_moderation_reminders()
returns table (stage text, post_id uuid, ping_id uuid, first_flagged_at timestamptz)
language sql security definer set search_path = '' as $$
  with open_items as (
    select r.wall_post_id as post_id, r.ping_id, min(r.created_at) as first_flagged_at
    from public.reports r where r.status = 'open' group by 1, 2
  ), due as (
    select st.stage, o.post_id, o.ping_id, o.first_flagged_at
    from open_items o
    cross join (values ('new', interval '0'), ('12h', interval '12 hours'), ('20h', interval '20 hours')) st(stage, age)
    where o.first_flagged_at <= now() - st.age
      and not exists (select 1 from public.moderation_reminders m
                      where m.post_id is not distinct from o.post_id and m.ping_id is not distinct from o.ping_id
                        and m.stage = st.stage)
  ), ins as (
    insert into public.moderation_reminders (post_id, ping_id, stage)
    select post_id, ping_id, stage from due
    on conflict do nothing
    returning 1
  )
  select * from due
$$;

-- Daily: keep removed posts, reports and actions 12 months for appeals and
-- strike counting, then delete (spec guess). Author-deleted posts go after 30 days (GUESS).
create function public.purge_moderation_history() returns void
language sql security definer set search_path = '' as $$
  delete from public.wall_posts where status = 'removed' and removed_at < now() - interval '12 months';
  delete from public.wall_posts where status = 'deleted' and created_at < now() - interval '30 days';
  delete from public.reports where status <> 'open' and resolved_at < now() - interval '12 months';
  delete from public.moderation_actions where created_at < now() - interval '12 months';
$$;

-- =============================================================================
-- Row Level Security + grants
-- Supabase grants ALL on public tables to anon/authenticated by default, so
-- revoke first, then grant only what each table needs.
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['app_settings','profiles','push_tokens','bible_verses','struggles',
    'scripture_passages','passage_struggles','prayer_requests','prayer_request_scriptures',
    'pings','saved_prayers','wall_posts','amens','reports','post_hides','blocks',
    'moderation_actions','moderation_reminders','member_notices']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Functions: nothing executable by anon; only RPCs the app calls are exposed.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.request_intercessors(uuid, text), public.cancel_intercessor_request(uuid),
  public.accept_ping(uuid), public.pass_ping(uuid), public.mark_prayed(uuid),
  public.get_my_pings(boolean), public.get_wall_feed(public.wall_category, timestamptz, int),
  public.my_wall_quota(), public.delete_my_wall_post(uuid),
  public.report_post(uuid, public.report_reason, text, boolean),
  public.report_ping(uuid, public.report_reason, text),
  public.block_author(uuid), public.my_blocked_authors(), public.unblock(uuid),
  public.get_moderation_queue(),
  public.moderate(uuid, public.moderation_action, public.report_reason),
  public.moderate_ping_report(uuid, public.moderation_action, public.report_reason),
  public.is_moderator(), public.is_active_member()
to authenticated;
-- Edge Function only (service role): create_wall_post, claim_moderation_reminders,
-- sword_quota_ok, match_scriptures, rollover_pings, purge_moderation_history.
-- Helpers used inside RLS policies must be executable by the caller.
grant execute on function public.is_blocked_between(uuid, uuid), public.can_see_post(uuid), public.settings() to authenticated;

-- app_settings: readable (client shows limits), not writable
grant select on public.app_settings to authenticated;
create policy settings_read on public.app_settings for select to authenticated using (true);

-- profiles: own row only; members may change only their own preference columns
grant select on public.profiles to authenticated;
grant update (first_name, last_initial, show_name_on_wall, is_available_to_pray,
              notify_pings, notify_amens, notify_wall, terms_accepted_at,
              guidelines_accepted_at, guidelines_version, keep_wall_posts_on_delete)
  on public.profiles to authenticated;
-- Moderators do NOT get a wider read here: they see the opted-in first name
-- only, through get_moderation_queue().
create policy profiles_self_read   on public.profiles for select to authenticated
  using (id = auth.uid());
create policy profiles_self_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and status = 'active');

-- push tokens: own
grant select, insert, update (last_seen_at), delete on public.push_tokens to authenticated;
create policy push_tokens_own on public.push_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- scripture: read-only reference data (embeddings excluded to keep payloads small)
grant select on public.bible_verses, public.struggles, public.passage_struggles to authenticated;
grant select (id, book_order, chapter, verse_start, verse_end, reference, content, is_active)
  on public.scripture_passages to authenticated;
create policy bible_read     on public.bible_verses       for select to authenticated using (true);
create policy struggles_read on public.struggles          for select to authenticated using (true);
create policy ps_read        on public.passage_struggles  for select to authenticated using (true);
create policy passages_read  on public.scripture_passages for select to authenticated
  using (is_active or public.is_moderator());

-- prayer_requests: requester only. Inserts come from the Edge Function (service role).
-- Realtime: the requester's tracker subscribes to UPDATEs on their own row
-- (status, accepted_count, prayed_count) — RLS keeps everyone else out.
grant select, delete on public.prayer_requests to authenticated;
create policy requests_own_read   on public.prayer_requests for select to authenticated
  using (requester_id = auth.uid());
create policy requests_own_delete on public.prayer_requests for delete to authenticated
  using (requester_id = auth.uid());

grant select on public.prayer_request_scriptures to authenticated;
create policy prs_own_read on public.prayer_request_scriptures for select to authenticated
  using (exists (select 1 from public.prayer_requests r where r.id = request_id and r.requester_id = auth.uid()));

-- pings: intercessor sees own rows (Realtime INSERT for the in-app alert). Writes via RPC only.
-- Requester has no access at all, so intercessor identities are never exposed.
grant select (id, request_id, batch_no, status, pinged_at, expires_at, responded_at, prayed_at, intercessor_id)
  on public.pings to authenticated;
create policy pings_own_read on public.pings for select to authenticated
  using (intercessor_id = auth.uid());

-- saved prayers: own
grant select, insert, update (note), delete on public.saved_prayers to authenticated;
create policy saved_own on public.saved_prayers for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- wall_posts: inserts only through the `wall-post` Edge Function (create_wall_post),
-- so the pre-post check can't be skipped. Members read their own raw rows
-- (including "Waiting for review"); everyone else reads get_wall_feed().
grant select on public.wall_posts to authenticated;
create policy wall_read_own on public.wall_posts for select to authenticated
  using (author_id = auth.uid());

-- amens: one per member per post they can see. No un-Amen (GUESS).
grant select, insert (post_id, user_id) on public.amens to authenticated;
create policy amens_own_read on public.amens for select to authenticated using (user_id = auth.uid());
create policy amens_insert   on public.amens for insert to authenticated
  with check (user_id = auth.uid() and public.can_see_post(post_id));

-- reports: filed via report_post / report_ping; members read only their own.
-- A member can never see who reported or who blocked whom.
grant select (id, wall_post_id, ping_id, reason, note, status, created_at) on public.reports to authenticated;
create policy reports_own_read on public.reports for select to authenticated using (reporter_id = auth.uid());

grant select on public.post_hides to authenticated;
create policy post_hides_own on public.post_hides for select to authenticated using (user_id = auth.uid());

-- blocks: no direct access; use block_author / my_blocked_authors / unblock.

-- notices: own cards; the app marks them read
grant select, update (read_at) on public.member_notices to authenticated;
create policy notices_own_read on public.member_notices for select to authenticated using (user_id = auth.uid());
create policy notices_own_mark on public.member_notices for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- moderation_actions, moderation_reminders: no client access (audit log).

-- =============================================================================
-- Storage: private bucket for Sword voice notes, path "<user_id>/<file>"
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sword-audio', 'sword-audio', false, 10485760,
        array['audio/m4a','audio/mp4','audio/aac','audio/mpeg','audio/wav','audio/webm'])
on conflict (id) do nothing;

create policy sword_audio_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'sword-audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy sword_audio_read   on storage.objects for select to authenticated
  using (bucket_id = 'sword-audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy sword_audio_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sword-audio' and (storage.foldername(name))[1] = auth.uid()::text);

-- =============================================================================
-- Realtime + cron (skipped automatically where the extension isn't present)
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.pings, public.prayer_requests;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('rollover-pings', '15 seconds', 'select public.rollover_pings()');
    perform cron.schedule('purge-moderation-history', '17 3 * * *', 'select public.purge_moderation_history()');
  end if;
end $$;
