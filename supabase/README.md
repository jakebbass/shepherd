# Shepherd V1 database (Supabase)

- `migrations/20261212000000_v1_schema.sql`: the V1 schema migration (apply with `supabase db push` or the Supabase migration tools).
- `migrations/20261218000000_rename_sword_to_refuge.sql`: renames the Sword feature to Refuge (Psalm 46:1): `refuge_uses_per_day`, `refuge_quota_ok()`, bucket `refuge-audio` and its policies. Delete the empty `sword-audio` bucket in the dashboard afterwards (Supabase blocks deleting buckets from SQL).
- `migrations/20261218010000_private_helpers.sql`: moves the RLS helpers `settings()`, `is_blocked_between()` and `can_see_post()` into a `private` schema that the Data API doesn't expose. Apply after the Refuge rename.
- `migrations/20261212205637_health_data_consent.sql`: separate, withdrawable consent for consumer health data (WA My Health My Data Act, NV SB 370) before Refuge collects anything. Adds `health_data_consents` (append-only record), `app_settings.health_consent_version`, and `grant_health_consent()`, `withdraw_health_consent()`, `has_health_consent(user)`. The `refuge` Edge Function must call `has_health_consent(requester)` before storing audio, transcribing or calling a model. Applied to the live project on 2026-12-12.
- `migrations/20261218020000_health_consent_private_settings.sql`: re-points the three consent functions at `private.settings()`, because the private-helpers migration drops `public.settings()`. Apply right after `20261218010000_private_helpers.sql`, never before it.
- Live project migration history: the V1 schema was applied without a history row, so before using `supabase db push` run `supabase migration repair --status applied 20261212000000` once.
- `tests/test_v1.sql` (run: `psql -f tests/supabase_stub.sql`, each migration in order, then `psql -f tests/test_v1.sql` on a scratch Postgres 16 + pgvector; do not run against Supabase): 74 behaviour checks (anonymity, ping engine, Wall cap, Amens, reports, strikes, blocks, account deletion, Refuge quota and storage). `tests/supabase_stub.sql` fakes the bits of Supabase needed to run them on plain Postgres 16 + pgvector. All 74 pass as of 2026-12-18. `tests/test_health_consent.sql` (stub, every migration in order, then this file on a fresh database): 15 consent checks.
- `migrations/20261218040000_refuge_limit_and_quota.sql` + `tests/test_refuge.sql` (17 checks, fresh DB after the stub and every migration): Refuge limit 5 a day (decided by Jake 2026-12-18) `my_refuge_quota()` (uses left, limit, when the next use frees up) for the app, and `refuge_begin()` (service role) which claims a use atomically so parallel submissions can't pass the limit. Apply after the Wall topics migration.
- `seed/refuge_passages.json` → `migrations/20261218060000_refuge_scripture_library.sql`: the Refuge Scripture library, 95 verbatim WEB passages tagged by struggle, approved by Jake 2026-12-18 (active, vetted). Built by `scripts/build-refuge-passages.py`. Embeddings are filled in by the `refuge` Edge Function (`{"warm": true}`, or lazily on first use).
- `migrations/20261218030000_wall_topics.sql` + `tests/test_wall_topics.sql` (14 checks, run on a fresh DB after the stub and every migration in order): topics on Wall posts, see below. Apply after `20261218020000_health_consent_private_settings.sql`.
- `migrations/20261218050000_ping_push.sql` + `tests/test_ping_push.sql` (29 checks, fresh DB after the stub and every migration): push notifications for pings, see "Ping pushes" below. Apply after the Wall topics migration (and after the Refuge thread's 20261218040000 if present).
- `migrations/20261218070000_wall_live.sql` + `tests/test_wall_live.sql` (18 checks, fresh DB after the stub and every migration): moderator pushes and ban sign-out, see "The Wall" below. Apply after the Scripture library migration.
- Wall moderation rules follow the spec "Shepherd V1: Wall reporting, blocking and moderation" (https://claude.ai/artifact/241nqvLvRjVjc4kQrcK87Y).

## How privacy is enforced
Raw tables are readable only by their owner. Anything one member sees about another goes through a SECURITY DEFINER function that returns only safe columns:

| Who | Sees | Never sees |
|---|---|---|
| Intercessor | `get_my_pings()`: approved 280-char summary, struggle, scripture after accepting | requester id, transcript, crisis flag |
| Requester | own `prayer_requests` row (Realtime on `status`, `accepted_count`, `prayed_count`) | who was pinged or who accepted |
| Wall reader | `get_wall_feed()`: label ("A brother or sister in Christ" / "Sarah M."), body, Amen count | author id |
| Blocker | `my_blocked_authors()`: snippet of the post they blocked from | the blocked person's id |
| Moderator | `get_moderation_queue()`: post, reasons, counts, author history counts, first name only if the author opted in | email, ids, requester names |

## Tables
profiles, push_tokens (Expo), health_data_consents, app_settings (all tunables), bible_verses, struggles, scripture_passages (vetted, vector(1536), HNSW), passage_struggles, prayer_requests, prayer_request_scriptures, pings, saved_prayers, wall_posts, amens, reports, post_hides, blocks, moderation_actions, moderation_reminders, member_notices. Private storage bucket `refuge-audio` (path `<user_id>/...`).

## Server-enforced rules
- **Wall posting**: only through `create_wall_post` (service role), so the pre-post check can't be skipped. Verdict `clear` → live, `review`/`self_harm` → "Waiting for review" (max 3 held). 2 live posts per rolling 24h (deleted or removed posts still count; held posts don't), 300 words, guidelines must be accepted, not paused, not banned. Error `wall_post_limit` / `posting_paused` carry the next allowed time in `hint`; `my_wall_quota()` gives it up front.
- **Reports** (`report_post`): post leaves the reporter's feed at once; hidden for everyone at 3 distinct members or 1 "Threat or violence"/"Sexual or inappropriate" report. 2 blocks of one author in 7 days also queue their latest post.
- **Moderation** (`moderate`, `moderate_ping_report`): keep (also approves held posts), remove, remove and pause, ban. Strikes over 12 months: notice → 7-day pause → ban; threat/sexual ban at once; "Not backed by Scripture" and "Someone may be in danger" never count. Ban removes all their posts and takes them out of the intercessor pool. Author notices are in-app cards (`member_notices`), no push.
- **Reminders**: `claim_moderation_reminders()` returns items due a push (new, 12h, 20h), each once.
- **Account deletion**: `profiles.keep_wall_posts_on_delete` false (default) deletes their posts; true keeps live posts with the anonymous label and no link to any account.
- **Pings**: 3 to 5 per batch, 3-minute window, closes at 2 accepts (row lock prevents overshoot), up to 5 batches, nobody pinged twice, requester never pinged, one open ping per intercessor, least-recently-pinged first. `rollover_pings()` every 15s via pg_cron. Blocks don't apply to pings (spec).
- **Crisis**: a crisis-flagged request gets 911/988 only and `request_intercessors` refuses it (`crisis_hotline_only`).
- **Caps**: 5 Refuge uses per rolling 24h (`refuge_quota_ok()`), 3 intercessor requests/day.
- **Retention**: removed posts, closed reports and moderation log kept 12 months; author-deleted posts purged after 30 days (daily cron).
- `enforce_subscription` flag (off for the founding cohort) gates pinging on trial/RevenueCat entitlement.

- **Wall topics**: each post can carry one optional topic (`wall_posts.struggle_slug`), picked from `struggles` rows with `on_wall = true`, shown by their `wall_label` ("Overcoming Lust", "Learning to Forgive", ...) in `sort_order`. Same list Refuge tags requests with. App calls `get_wall_topics()` for the picker and chips, `get_wall_feed(p_topic => ...)` to filter, `set_my_wall_post_topic()` to fix a topic; `create_wall_post(..., p_topic)` refuses topics not on the Wall (`wall_unknown_topic`). Add or rename topics by editing `struggles` rows.

## Ping pushes
- Triggers queue one row per notification in `private.push_outbox` (not exposed to the Data API): `ping` to each intercessor when a batch goes out (rollovers included), and to the requester `covered` (enough people committed), `prayed` (each "I Have Prayed") and `unanswered` (all batches ran out). Cancelling sends nothing.
- After commit, pg_net POSTs to the URL in Vault secret `push_function_url` (one call per batch) with Vault secret `push_kick_secret` in the `x-push-secret` header; the function refuses calls without it (function secret `PUSH_KICK_SECRET`). The `send-push` Edge Function calls `claim_push_batch()` and `finish_push()` (service role only), sends through Expo, and deletes tokens Expo reports as `DeviceNotRegistered`. Without both Vault secrets, rows just wait.
- pg_cron job `retry-push` (every 20s) re-kicks the function while anything waits more than 15s. Claims are leased for 1 minute; 3 attempts, then dropped. Ping pushes are dropped once the ping is answered, closed or within 10s of expiring; anything older than 30 minutes is dropped; rows older than 7 days are deleted.
- Push text never includes the request summary (lock screens). The app shows the summary after the tap.

## Edge Functions this assumes
- `refuge` (built, `functions/refuge/`): sign-in → not banned, `has_health_consent()`, `refuge_begin()` claims a use (released if anything fails) → voice: download, transcribe, delete the audio → crisis check (keyword screen OR triage model, which also picks the struggle; triage unreachable after a retry = crisis). Crisis → 911/988 only, no Scripture or prayer, never pinged (Jake, 2026-12-18) → embed → `match_scriptures()` (struggle first, then whole library) → prayer under 150 words, checked for verbatim quotes and retried once, hand-written fallback prayer if it still fails → fill in the claimed `prayer_requests` row (with an AI-drafted `share_summary` the member approves before pinging; none for crisis) + `prayer_request_scriptures`. All AI calls go through OpenRouter (`OPENROUTER_API_KEY`). Unit tests: `deno test supabase/functions/refuge/`.
- `wall-post` (built, `functions/wall-post/`): sign-in → banned/paused/2-a-day check → word and link list (links, phone numbers, emails, handles, slurs, explicit sexual words, clear profanity: refused with "Please remove ..." and never stored) → crisis screen (`_shared/crisis.ts`, same as Refuge) + content model (Claude Haiku 5.5 via OpenRouter, `WALL_CHECK_MODEL` overrides). Self-harm → held + 911/988 for the author; unsure or model unreachable → held for review; clear hate/sexual/threat/spam → refused; otherwise live → `create_wall_post()`. What the check said is stored in `wall_posts.filter_result` for moderators. Unit tests: `deno test supabase/functions/wall-post/`.
- `send-push`: drains `private.push_outbox` to the Expo push service (see "Ping pushes"). Deploy with `--no-verify-jwt`; it checks the `x-push-secret` header instead.
- Moderator reminders are SQL, not a separate function: pg_cron `moderation-reminders` (every minute) runs `private.queue_moderation_pushes()`, which turns `claim_moderation_reminders()` into one `moderation` push per moderator (kind `moderation`, detail `new:<n>`, `12h` or `20h`), delivered by `send-push`.
- Ban sign-out is SQL too: a trigger on `profiles.status` → `banned` deletes the member's `auth.sessions` (refresh tokens) and push tokens. The app shows the closed-account screen.
- `delete-account`: sets the keep/remove choice, then deletes the auth user.
- `revenuecat-webhook`: writes `profiles.entitlement_*`.

All guesses are marked `-- GUESS:` in the SQL.
