-- =============================================================================
-- Move internal helpers out of the public API.
--
-- settings(), is_blocked_between() and can_see_post() are used inside RLS
-- policies and other functions, so `authenticated` must be able to execute
-- them. In `public` that also made them callable as RPCs through the Data API.
-- The `private` schema is not exposed by the Data API, so they stay usable by
-- policies but can no longer be called from the app.
--
-- Steps: create the helpers in `private`, re-point every function and policy
-- that used the public copies, then drop the public copies. Function bodies
-- below are unchanged apart from the private.* references.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create function private.settings() returns public.app_settings
language sql stable security definer set search_path = '' as
$$ select * from public.app_settings limit 1 $$;

create function private.is_blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.blocks
                  where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)) $$;

-- Policies run with the caller's RLS, and members can't read others' raw
-- wall_posts, so post visibility checks go through this definer helper.
create function private.can_see_post(p_post_id uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.wall_posts w
                  where w.id = p_post_id and w.status = 'live'
                    and not private.is_blocked_between(auth.uid(), w.author_id)) $$;

revoke execute on all functions in schema private from public, anon;
grant execute on function private.settings(), private.is_blocked_between(uuid, uuid),
  private.can_see_post(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Re-point dependent functions (grants and triggers are kept by OR REPLACE)
-- -----------------------------------------------------------------------------
create or replace function public.before_wall_post_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s        public.app_settings := private.settings();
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

create or replace function public.after_report_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; severe boolean;
begin
  if new.wall_post_id is not null and new.source = 'member' then
    select count(distinct reporter_id), bool_or(reason in ('threat', 'sexual'))
      into n, severe
    from public.reports where wall_post_id = new.wall_post_id and status = 'open' and source = 'member';
    if n >= (private.settings()).auto_hide_report_count or severe then
      update public.wall_posts set status = 'hidden'
      where id = new.wall_post_id and status = 'live';
    end if;
  end if;
  return null;
end $$;

create or replace function public.after_block_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; latest uuid;
begin
  select count(*) into n from public.blocks
  where blocked_id = new.blocked_id and created_at > now() - interval '7 days';
  if n >= (private.settings()).block_signal_count then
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

create or replace function public.refuge_quota_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < (private.settings()).refuge_uses_per_day
  from public.prayer_requests where requester_id = p_user and created_at > now() - interval '24 hours'
$$;

create or replace function public.dispatch_ping_batch(p_request_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s     public.app_settings := private.settings();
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

create or replace function public.request_intercessors(p_request_id uuid, p_share_summary text) returns int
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
  if used >= (private.settings()).intercessor_requests_per_day then
    raise exception 'ping_limit' using errcode = 'P0001';
  end if;

  update public.prayer_requests
     set share_summary = btrim(p_share_summary), summary_approved_at = now(),
         status = 'pinging', pinging_started_at = now()
   where id = p_request_id;
  return public.dispatch_ping_batch(p_request_id);
end $$;

create or replace function public.accept_ping(p_ping_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  pg  public.pings;
  req public.prayer_requests;
  s   public.app_settings := private.settings();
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

create or replace function public.get_wall_feed(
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
    and not private.is_blocked_between(auth.uid(), w.author_id)
    and not exists (select 1 from public.post_hides h where h.user_id = auth.uid() and h.post_id = w.id)
  order by w.published_at desc
  limit least(greatest(p_limit, 1), 50)
$$;

create or replace function public.my_wall_quota()
returns table (posts_left int, next_post_at timestamptz, paused_until timestamptz)
language sql stable security definer set search_path = '' as $$
  with s as (select * from private.settings()),
  recent as (select published_at from public.wall_posts
             where author_id = auth.uid() and published_at > now() - (select wall_post_window from s))
  select greatest((select wall_posts_per_window from s) - (select count(*) from recent)::int, 0),
         case when (select count(*) from recent) >= (select wall_posts_per_window from s)
              then (select min(published_at) from recent) + (select wall_post_window from s) end,
         (select posting_paused_until from public.profiles where id = auth.uid() and posting_paused_until > now())
$$;

create or replace function public.author_history(p_user uuid)
returns table (past_removals int, open_reports int)
language sql stable security definer set search_path = '' as $$
  select (select count(*)::int from public.moderation_actions
          where target_user_id = p_user and action <> 'keep' and created_at > now() - (private.settings()).strike_window),
         (select count(*)::int from public.reports r
          left join public.wall_posts w on w.id = r.wall_post_id
          left join public.pings pg on pg.id = r.ping_id
          left join public.prayer_requests pr on pr.id = pg.request_id
          where r.status = 'open' and coalesce(w.author_id, pr.requester_id) = p_user)
$$;

create or replace function public.apply_moderation(
  p_target uuid, p_action public.moderation_action, p_reason public.report_reason,
  p_post_id uuid, p_ping_id uuid
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s         public.app_settings := private.settings();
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

-- -----------------------------------------------------------------------------
-- Re-point policies
-- -----------------------------------------------------------------------------
drop policy amens_insert on public.amens;
create policy amens_insert on public.amens for insert to authenticated
  with check (user_id = auth.uid() and private.can_see_post(post_id));

-- -----------------------------------------------------------------------------
-- Drop the public copies. Fails loudly if anything still depends on them.
-- -----------------------------------------------------------------------------
drop function public.can_see_post(uuid);
drop function public.is_blocked_between(uuid, uuid);
drop function public.settings();
