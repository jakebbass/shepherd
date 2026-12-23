-- Emails the owner when someone joins the waitlist or makes an app account.
--
-- A cron job looks for new people every minute, so nothing here runs inside a sign-up and a failed alert can
-- never block one. Everyone new since the last alert goes in one email.
--
-- Resend's free plan sends 100 emails a day, shared with sign-in codes and the waitlist emails. So at most 10
-- alerts go out in 24 hours, and only 1 on days when alerts plus waitlist emails would pass 80. People who sign
-- up beyond that are held and arrive together in the next alert.
--
-- Vault holds the Resend key (`resend_events_key`, shared with the waitlist emails) and the address to alert
-- (`signup_alert_to`; this repository is public). Until both exist nothing is sent.

create table private.signup_alerts (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  request_id bigint,                                      -- pg_net request, to check Resend's answer
  failed     boolean not null default false
);

-- Who has been included in an alert. No row = still to be announced.
create table private.signup_alert_people (
  kind     text not null check (kind in ('waitlist', 'member')),
  person   text not null,                                 -- waitlist email, or auth.users id
  alert_id bigint references private.signup_alerts (id) on delete cascade,   -- null = joined before alerts existed
  primary key (kind, person)
);
alter table private.signup_alerts enable row level security;
alter table private.signup_alert_people enable row level security;
revoke all on private.signup_alerts, private.signup_alert_people from public, anon, authenticated;

-- Real sign-ups only: accounts that confirmed their email, and not Resend's test addresses.
create view private.signups as
  select 'waitlist' as kind, email as person, created_at from public.waitlist where email not like '%@resend.dev'
  union all
  select 'member', id::text, email_confirmed_at from auth.users where email_confirmed_at is not null;
revoke all on private.signups from public, anon, authenticated;

insert into private.signup_alert_people (kind, person) select kind, person from private.signups;

create function private.send_signup_alert() returns void
language plpgsql security definer set search_path = '' as $$
declare
  api_key text;
  recipient text;
  sent int;
  campaign int;
  alert bigint;
  request bigint;
  new_waitlist int;
  new_members int;
  waitlist_total int;
  member_total int;
  headline text;
  addresses text;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    return;                                               -- local tests / not configured yet
  end if;
  execute 'select max(decrypted_secret) filter (where name = $1), max(decrypted_secret) filter (where name = $2)
             from vault.decrypted_secrets'
    into api_key, recipient using 'resend_events_key', 'signup_alert_to';
  if api_key is null or recipient is null then return; end if;
  if not pg_try_advisory_xact_lock(hashtext('send_signup_alert')) then return; end if;

  -- Resend refused it or couldn't be reached: announce those people again, an hour after the failed try.
  execute $q$
    update private.signup_alerts a set failed = true
      from net._http_response r
     where r.id = a.request_id and not a.failed and (r.status_code is null or r.status_code >= 400) $q$;
  delete from private.signup_alert_people p using private.signup_alerts a where a.id = p.alert_id and a.failed;
  -- Keep no trace of people who deleted their account or were taken off the waitlist.
  delete from private.signup_alert_people p
   where not exists (select 1 from private.signups s where s.kind = p.kind and s.person = p.person);
  if exists (select 1 from private.signup_alerts where failed and created_at > now() - interval '1 hour') then
    return;
  end if;

  select count(*) into sent from private.signup_alerts
   where not failed and created_at > now() - interval '24 hours';
  -- Waitlist emails in the last 24 hours: day 0, 3 and 8 of the sequence.
  select count(*) into campaign
    from public.waitlist w cross join (values (0), (3), (8)) as step (days)
   where w.emails_started_at > now() - make_interval(days => step.days + 1)
     and w.emails_started_at <= now() - make_interval(days => step.days);
  if sent >= 10 or (sent >= 1 and sent + campaign >= 80) then return; end if;

  if not exists (select 1 from private.signups s where not exists
      (select 1 from private.signup_alert_people p where p.kind = s.kind and p.person = s.person)) then
    return;
  end if;

  -- Claim the new people first and write the email from those rows, so someone who joins meanwhile is left for
  -- the next alert.
  insert into private.signup_alerts default values returning id into alert;
  insert into private.signup_alert_people (kind, person, alert_id)
    select s.kind, s.person, alert from private.signups s on conflict do nothing;

  select count(*) filter (where s.kind = 'waitlist' and p.alert_id = alert),
         count(*) filter (where s.kind = 'member' and p.alert_id = alert),
         count(*) filter (where s.kind = 'waitlist'),
         count(*) filter (where s.kind = 'member')
    into new_waitlist, new_members, waitlist_total, member_total
    from private.signups s join private.signup_alert_people p using (kind, person);

  -- Newest 25. App members are counted but never named: their addresses stay in auth.users.
  select string_agg(n.person, E'\n' order by n.created_at desc) into addresses
    from (select s.person, s.created_at
            from private.signups s join private.signup_alert_people p using (kind, person)
           where s.kind = 'waitlist' and p.alert_id = alert
           order by s.created_at desc limit 25) n;

  headline := concat_ws(' and ',
    case when new_waitlist = 1 then format('new waitlist sign-up (#%s)', waitlist_total)
         when new_waitlist > 1 then format('%s new waitlist sign-ups (#%s)', new_waitlist, waitlist_total) end,
    case when new_members = 1 then format('new app user (#%s)', member_total)
         when new_members > 1 then format('%s new app users (#%s)', new_members, member_total) end);
  headline := upper(left(headline, 1)) || substr(headline, 2);

  -- Plain text on purpose: anyone can type anything into the waitlist form.
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
    into request
    using 'https://api.resend.com/emails',
          jsonb_build_object(
            'from', 'Shepherd sign-ups <disciple@truthshepherd.com>',
            'to', jsonb_build_array(recipient),
            'subject', headline,
            'text', concat_ws(E'\n\n', headline, addresses,
              case when new_waitlist > 25 then format('...and %s more.', new_waitlist - 25) end,
              format(E'Waitlist total: %s\nApp users total: %s', waitlist_total, member_total))),
          jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key);
  update private.signup_alerts set request_id = request where id = alert;
end $$;
revoke all on function private.send_signup_alert() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('signup-alerts', '* * * * *', 'select private.send_signup_alert()');
  end if;
end $$;
