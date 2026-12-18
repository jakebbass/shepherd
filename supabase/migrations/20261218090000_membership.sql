-- =============================================================================
-- Membership (RevenueCat): 1-month free trial, then $7/month or $40/year.
--
-- Who has access (has_membership):
--   * everyone, while app_settings.enforce_subscription is off (founding cohort), or
--   * a RevenueCat "member" entitlement that hasn't expired (written only by
--     the revenuecat-webhook Edge Function, service role), or
--   * profiles.trial_ends_at in the future (accounts made before this migration
--     keep the app-side trial they were given).
--
-- The free month itself is the store's introductory offer (App Store / Google
-- Play), so new accounts no longer get an app-side trial: trial_ends_at now
-- defaults to null. GUESS (2026-12-18): store trial over a no-card trial,
-- because Apple/Google allow one trial per store account, so deleting and
-- re-creating a Shepherd account can't restart it.
--
-- What needs a membership once enforce_subscription is on:
--   * Refuge (refuge_begin), asking intercessors (request_intercessors, already
--     checked) and posting on the Wall (create_wall_post).
--   * Being in the intercessor pool only if
--     app_settings.intercession_requires_membership is on. Off: Jake decided
--     2026-12-18 that praying for others stays free.
-- Reading the Wall, Amens, Settings and account deletion never need one.
-- =============================================================================

alter table public.app_settings
  add column intercession_requires_membership boolean not null default false; -- decided (Jake, 2026-12-18): praying for others stays free

alter table public.profiles
  alter column trial_ends_at set default null,
  -- Written only by the revenuecat-webhook Edge Function (service role), like entitlement_active.
  add column entitlement_product    text,          -- store product id, e.g. shepherd_monthly
  add column entitlement_period     text,          -- RevenueCat period type: trial, intro or normal
  add column entitlement_will_renew boolean,       -- false once they cancel (access lasts until expiry)
  add column entitlement_billing_issue boolean not null default false,
  add column entitlement_synced_at  timestamptz;

-- -----------------------------------------------------------------------------
-- Access check, by user id. Service role only (Edge Functions); other
-- functions call it as definer.
-- -----------------------------------------------------------------------------
create function public.has_membership(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (
     select 1 from public.profiles p
     where p.id = p_user
       and ( not (select s.enforce_subscription from public.app_settings s limit 1)
             or (p.entitlement_active and (p.entitlement_expires_at is null or p.entitlement_expires_at > now()))
             or p.trial_ends_at > now() )) $$;
revoke execute on function public.has_membership(uuid) from public, anon, authenticated;
grant execute on function public.has_membership(uuid) to service_role;

-- Same rule for the signed-in member (used by request_intercessors). Now also
-- treats an entitlement past its expiry date as lapsed, in case the
-- EXPIRATION webhook is late.
create or replace function public.is_active_member() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.status = 'active')
          and public.has_membership(auth.uid()) $$;

-- What the app shows in Settings and uses to decide when to open the
-- membership screen. The store (RevenueCat SDK) is the source for prices.
create function public.my_membership()
returns table (
  enforced boolean, has_access boolean, intercession_requires_membership boolean,
  entitlement_active boolean, expires_at timestamptz, trial_ends_at timestamptz,
  product text, period text, will_renew boolean, billing_issue boolean
)
language sql stable security definer set search_path = '' as $$
  select s.enforce_subscription,
         public.has_membership(p.id),
         s.intercession_requires_membership,
         p.entitlement_active and (p.entitlement_expires_at is null or p.entitlement_expires_at > now()),
         p.entitlement_expires_at, p.trial_ends_at,
         p.entitlement_product, p.entitlement_period, p.entitlement_will_renew, p.entitlement_billing_issue
  from public.profiles p, public.app_settings s
  where p.id = auth.uid()
$$;
revoke execute on function public.my_membership() from public, anon;
grant execute on function public.my_membership() to authenticated;

-- -----------------------------------------------------------------------------
-- Refuge: same as 20261218040000 plus the membership check.
-- -----------------------------------------------------------------------------
create or replace function public.refuge_begin(p_user uuid, p_mode public.input_mode) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  perform 1 from public.profiles where id = p_user for update;
  if not found then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
  if not public.has_membership(p_user) then
    raise exception 'subscription_required' using errcode = 'P0001';
  end if;
  if not public.refuge_quota_ok(p_user) then
    raise exception 'refuge_limit' using errcode = 'P0001';
  end if;
  insert into public.prayer_requests (requester_id, input_mode, burden_text)
  values (p_user, p_mode, '')
  returning id into rid;
  return rid;
end $$;

-- -----------------------------------------------------------------------------
-- Wall posting: same as 20261218030000 plus the membership check.
-- -----------------------------------------------------------------------------
create or replace function public.create_wall_post(
  p_author_id uuid, p_category public.wall_category, p_body text,
  p_display_mode public.author_display, p_source_request_id uuid,
  p_verdict public.filter_verdict, p_filter_result jsonb default null,
  p_topic text default null
) returns table (post_id uuid, status public.wall_post_status)
language plpgsql security definer set search_path = '' as $$
declare r public.wall_posts;
begin
  if not public.has_membership(p_author_id) then
    raise exception 'subscription_required' using errcode = 'P0001';
  end if;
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
revoke execute on function public.create_wall_post(uuid, public.wall_category, text, public.author_display,
  uuid, public.filter_verdict, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_wall_post(uuid, public.wall_category, text, public.author_display,
  uuid, public.filter_verdict, jsonb, text) to service_role;

-- -----------------------------------------------------------------------------
-- Intercessor pool, only when intercession_requires_membership is on:
-- turning "Available to Pray" on needs a membership, and lapsed members are
-- taken out of the pool (by the webhook's sync and by an hourly sweep for
-- trials and missed webhooks).
-- -----------------------------------------------------------------------------
create function public.guard_intercessor_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_available_to_pray and not old.is_available_to_pray
     and (select s.intercession_requires_membership from public.app_settings s limit 1)
     and not public.has_membership(new.id) then
    raise exception 'subscription_required' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger profiles_intercessor_membership before update of is_available_to_pray on public.profiles
  for each row execute function public.guard_intercessor_membership();

create function public.remove_lapsed_intercessors() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not (select s.intercession_requires_membership from public.app_settings s limit 1) then
    return 0;
  end if;
  update public.profiles p set is_available_to_pray = false
   where p.is_available_to_pray and not public.has_membership(p.id);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.remove_lapsed_intercessors() from public, anon, authenticated;
grant execute on function public.remove_lapsed_intercessors() to service_role;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('remove-lapsed-intercessors', '7 * * * *', 'select public.remove_lapsed_intercessors()');
  end if;
end $$;
