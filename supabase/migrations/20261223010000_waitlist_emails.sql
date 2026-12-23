-- Starts the waitlist emails in Resend when someone joins (copy and design: emails/build.mjs).
--
-- Each new sign-up is sent to Resend as a `waitlist.joined` event. The Resend automation listening for it sends
-- the welcome at once and the next two emails on days 3 and 8. The API key comes from Vault
-- (`resend_events_key`); until it exists, sign-ups simply wait and nothing is sent.
--
-- Only rows with source 'site-emails' get the sequence. The first form promised "One email when the app is
-- ready. Nothing else.", so people who joined through it (source 'site') get only the launch email.
--
-- At most 30 people are started in any 24 hours (90 emails a day at worst); the rest wait their turn. Anyone can type any address into the
-- form, and Resend's free plan sends 100 emails a day, which the app's sign-in codes share.

alter table public.waitlist
  add column emails_started_at timestamptz,
  add column emails_request_id bigint,                    -- pg_net request, to check Resend's answer
  add column emails_attempts   int not null default 0;

create function private.start_waitlist_emails() returns void
language plpgsql security definer set search_path = '' as $$
declare
  api_key text;
  room int;
  person record;
  request bigint;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
    return;                                               -- local tests / not configured yet
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into api_key using 'resend_events_key';
  if api_key is null then return; end if;

  -- One run at a time, so the daily cap holds. A run that finds another in progress leaves it to that one or
  -- to the next cron tick.
  if not pg_try_advisory_xact_lock(hashtext('start_waitlist_emails')) then return; end if;

  -- Resend refused it or couldn't be reached: try again, up to 3 times.
  execute $q$
    update public.waitlist w
       set emails_started_at = null, emails_request_id = null
      from net._http_response r
     where r.id = w.emails_request_id and w.emails_attempts < 3
       and (r.status_code is null or r.status_code >= 400) $q$;

  select 30 - count(*) into room from public.waitlist where emails_started_at > now() - interval '24 hours';

  for person in
    select email from public.waitlist
     where source = 'site-emails' and emails_started_at is null and emails_attempts < 3
     order by created_at
     limit greatest(room, 0)
  loop
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into request
      using 'https://api.resend.com/events/send',
            jsonb_build_object('event', 'waitlist.joined', 'email', person.email),
            jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || api_key);
    update public.waitlist
       set emails_started_at = now(), emails_request_id = request, emails_attempts = emails_attempts + 1
     where email = person.email;
  end loop;
end $$;
revoke all on function private.start_waitlist_emails() from public, anon, authenticated;

create function private.after_waitlist_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.start_waitlist_emails();
  return null;
exception when others then
  raise warning 'waitlist emails: %', sqlerrm;            -- never lose a sign-up over an email
  return null;
end $$;
revoke all on function private.after_waitlist_insert() from public, anon, authenticated;

create trigger waitlist_emails after insert on public.waitlist
  for each statement execute function private.after_waitlist_insert();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('waitlist-emails', '*/5 * * * *', 'select private.start_waitlist_emails()');
  end if;
end $$;
