-- Emails a member about 7 days before their free month ends or their membership renews.
--
-- RevenueCat's webhook keeps profiles.entitlement_* current, so an hourly job looks for memberships that will
-- renew in the next 7 days. Members who canceled, or whose payment is failing, are left out. If Resend refuses an
-- email it is tried again each hour, 3 times at most, and never later than 3 days before the renewal.
--
-- Uses the Resend key already in Vault (`resend_events_key`). Resend's free plan sends 100 emails a day, shared
-- with sign-in codes, so at most 50 reminders go out in 24 hours, soonest renewal first.

create table private.renewal_reminders (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  renews_at  timestamptz not null,
  created_at timestamptz not null default now(),
  request_id bigint,                                      -- pg_net request, to check Resend's answer
  failed     boolean not null default false
);
create index renewal_reminders_user_idx on private.renewal_reminders (user_id, created_at);
alter table private.renewal_reminders enable row level security;
revoke all on private.renewal_reminders from public, anon, authenticated;

create function private.send_renewal_reminders() returns void
language plpgsql security definer set search_path = '' as $$
declare
  api_key text;
  m record;
  reminder bigint;
  request bigint;
  trial boolean;
  plan text;
  day text;
  sent int;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    return;                                               -- local tests / not configured yet
  end if;
  execute 'select max(decrypted_secret) from vault.decrypted_secrets where name = $1'
    into api_key using 'resend_events_key';
  if api_key is null then return; end if;
  if not pg_try_advisory_xact_lock(hashtext('send_renewal_reminders')) then return; end if;

  execute $q$
    update private.renewal_reminders a set failed = true
      from net._http_response r
     where r.id = a.request_id and not a.failed and (r.status_code is null or r.status_code >= 400) $q$;

  select count(*) into sent from private.renewal_reminders
   where not failed and created_at > now() - interval '24 hours';

  for m in
    select p.id, p.first_name, p.entitlement_expires_at as renews_at, p.entitlement_product as product,
           p.entitlement_period as period, u.email
      from public.profiles p join auth.users u on u.id = p.id
     where p.entitlement_active and p.entitlement_will_renew and not p.entitlement_billing_issue
       and p.entitlement_expires_at > now() + interval '3 days'
       and p.entitlement_expires_at <= now() + interval '7 days'
       and u.email is not null
       -- One per renewal. Renewals are at least a month apart.
       and not exists (select 1 from private.renewal_reminders r
                        where r.user_id = p.id and not r.failed and r.created_at > now() - interval '14 days')
       and (select count(*) from private.renewal_reminders r
             where r.user_id = p.id and r.failed and r.created_at > now() - interval '14 days') < 3
     order by p.entitlement_expires_at
     limit greatest(50 - sent, 0)
  loop
    trial := m.period is not distinct from 'trial';
    plan := case when m.product like '%annual%' then 'yearly' else 'monthly' end;
    day := to_char(m.renews_at at time zone 'America/Chicago', 'FMMonth FMDD, YYYY');

    insert into private.renewal_reminders (user_id, renews_at) values (m.id, m.renews_at) returning id into reminder;
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into request
      using 'https://api.resend.com/emails',
            jsonb_build_object(
              'from', 'Shepherd <disciple@truthshepherd.com>',
              'reply_to', 'support@truthshepherd.com',
              'to', jsonb_build_array(m.email),
              'subject', case when trial then 'Your free month of Shepherd ends on ' || day
                              else 'Your Shepherd membership renews on ' || day end,
              'text', concat_ws(E'\n\n',
                'Hello' || coalesce(' ' || nullif(trim(m.first_name), ''), '') || ',',
                case when trial
                  then format('Your free month of Shepherd ends on %s. Your %s membership then starts, and your app store account is charged automatically unless you cancel first.', day, plan)
                  else format('Your %s Shepherd membership renews on %s. Your app store account is charged automatically unless you cancel first.', plan, day) end,
                'You don’t need to do anything to stay a member.',
                'To see the price, change your plan or cancel on an iPhone, open the Settings app, tap your name, then Subscriptions, then Shepherd. To avoid the charge, cancel at least 24 hours before the renewal date.',
                'https://apps.apple.com/account/subscriptions',
                'Questions? Reply to this email.',
                'Shepherd')),
            jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key,
                               'Idempotency-Key', 'renewal-reminder-' || reminder);
    update private.renewal_reminders set request_id = request where id = reminder;
  end loop;
end $$;
revoke all on function private.send_renewal_reminders() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('renewal-reminders', '23 * * * *', 'select private.send_renewal_reminders()');
  end if;
end $$;
