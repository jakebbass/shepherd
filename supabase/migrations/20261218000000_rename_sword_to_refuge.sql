-- =============================================================================
-- Shepherd: rename the "Sword" feature to "Refuge" (Psalm 46:1)
--
-- Decided by Jake 2026-12-18. Renames the database objects that carried the
-- old name. Nothing else changes: prayer_requests and every other table keep
-- their names, and no data moves.
--
--   app_settings.sword_uses_per_day  -> refuge_uses_per_day
--   public.sword_quota_ok(uuid)      -> public.refuge_quota_ok(uuid)
--   storage bucket sword-audio       -> refuge-audio (new bucket, same settings)
--   policies sword_audio_*           -> refuge_audio_*
--
-- The old sword-audio bucket held no files when this was written. Supabase
-- blocks deleting buckets from SQL, so delete the empty bucket in the
-- dashboard (Storage) after this runs.
-- =============================================================================

-- Setting
alter table public.app_settings rename column sword_uses_per_day to refuge_uses_per_day;

-- Quota check. Rename keeps the grants (service role only); the body is a
-- stored SQL string, so it is replaced to read the renamed column.
alter function public.sword_quota_ok(uuid) rename to refuge_quota_ok;

create or replace function public.refuge_quota_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) < (public.settings()).refuge_uses_per_day
  from public.prayer_requests where requester_id = p_user and created_at > now() - interval '24 hours'
$$;

-- Storage: private bucket for Refuge voice notes, path "<user_id>/<file>"
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('refuge-audio', 'refuge-audio', false, 10485760,
        array['audio/m4a','audio/mp4','audio/aac','audio/mpeg','audio/wav','audio/webm'])
on conflict (id) do nothing;

drop policy if exists sword_audio_upload on storage.objects;
drop policy if exists sword_audio_read   on storage.objects;
drop policy if exists sword_audio_delete on storage.objects;

create policy refuge_audio_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'refuge-audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy refuge_audio_read   on storage.objects for select to authenticated
  using (bucket_id = 'refuge-audio' and (storage.foldername(name))[1] = auth.uid()::text);
create policy refuge_audio_delete on storage.objects for delete to authenticated
  using (bucket_id = 'refuge-audio' and (storage.foldername(name))[1] = auth.uid()::text);
