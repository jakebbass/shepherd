// wall-post: the only way onto The Wall. Runs the pre-post check, then
// create_wall_post() (service role), so a changed app can't skip the check.
//
//   POST /functions/v1/wall-post   Authorization: Bearer <member's access token>
//   body: { "category": "testimony" | "scripture" | "answered_prayer",
//           "body": "...",
//           "topic": "lust" | null,              optional, a slug from get_wall_topics()
//           "display_mode": "anonymous" | "first_name",
//           "source_request_id": "<uuid>" | null } "Share to Wall" from Refuge
//
// 200 { post_id, status: "live" | "pending_review", crisis }
//   crisis = true when the post was held because it may mention self-harm:
//   the app shows 911/988 with the "waiting for review" message.
// Errors: { error, message, ...extra }
//   422 post_refused { kind }          clear rule break, nothing stored, text kept in the app
//   429 wall_post_limit { next_post_at }
//   403 posting_paused { until }, account_banned, guidelines_required
//   409 too_many_pending               3 posts already waiting for review
//   400 bad_request, wall_post_too_long, wall_unknown_topic
//
// Order (moderation spec Flow E):
//   1. who is calling; quick posting-rights check (banned, paused, 2 a day)
//      so nothing is sent to a model for a post that can't go up anyway
//   2. word and link list (check.ts) -> refuse
//   3. crisis screen (shared with Refuge) + content model (Claude Haiku 5.5
//      via OpenRouter; WALL_CHECK_MODEL overrides). Model unreachable -> held.
//   4. create_wall_post(): enforces the limits again, atomically
//
// Secrets: OPENROUTER_API_KEY (already set for Refuge). Deploy with
// --no-verify-jwt: the function checks the member's token itself.

import { createClient } from 'npm:@supabase/supabase-js@2';

import { screenForCrisis } from '../_shared/crisis.ts';
import { chatJson, models, OpenRouterError } from '../_shared/openrouter.ts';
import { checkMessages, checkSchema, countWords, decide, type ModelAnswer, refusalMessage, ruleCheck } from './check.ts';

const CATEGORIES = ['testimony', 'scripture', 'answered_prayer'] as const;
const DISPLAY = ['anonymous', 'first_name'] as const;
const MAX_CHARS = 2400; // wall_posts.body check
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) =>
  json(status, { error, message, ...extra });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const limitMessage = (next: string | null) =>
  'To keep The Wall calm and intentional, members can post up to 2 times daily.' +
  (next ? ` You can post again ${untilText(next)}.` : '');

// "in 5 hours" / "in 40 minutes": the app also has next_post_at to show local time.
function untilText(iso: string) {
  const mins = Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 60_000));
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.ceil(mins / 60);
  return `in ${hours} hour${hours === 1 ? '' : 's'}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');

  // 1. Who is calling, and what they sent.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = auth.user;
  if (!user) return fail(401, 'unauthorized', 'Please sign in again.');

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return fail(400, 'bad_request', 'Body must be JSON.');
  }
  const category = input.category as (typeof CATEGORIES)[number];
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n/g, '\n').trim() : '';
  const topic = typeof input.topic === 'string' && input.topic ? input.topic : null;
  const displayMode = (input.display_mode ?? 'anonymous') as (typeof DISPLAY)[number];
  const sourceRequestId = typeof input.source_request_id === 'string' && input.source_request_id ? input.source_request_id : null;
  if (!CATEGORIES.includes(category)) return fail(400, 'bad_request', 'Pick Testimony, Scripture or Answered Prayer.');
  if (!DISPLAY.includes(displayMode)) return fail(400, 'bad_request', 'Unknown display_mode.');
  if (sourceRequestId && !UUID.test(sourceRequestId)) return fail(400, 'bad_request', 'Unknown source_request_id.');
  if (body.length < 3) return fail(400, 'bad_request', 'Please write a little more.');
  if (body.length > MAX_CHARS || countWords(body) > 300) {
    return fail(400, 'wall_post_too_long', 'Posts can be up to 300 words.');
  }

  try {
    const gate = await checkRights(user.id);
    if (gate) return gate;

    // 2. Word and link list.
    const ruled = ruleCheck(body);
    if (ruled) return fail(422, 'post_refused', refusalMessage(ruled), { kind: ruled });

    // 3. Crisis screen + content model.
    const crisis = screenForCrisis(body);
    const model = await runModel(body);
    const decision = decide(crisis.crisis, model);
    if ('refuse' in decision) {
      return fail(422, 'post_refused', refusalMessage(decision.refuse), { kind: decision.refuse });
    }

    // 4. Store it. Limits are enforced again here, under a per-member lock.
    const { data, error } = await admin.rpc('create_wall_post', {
      p_author_id: user.id,
      p_category: category,
      p_body: body,
      p_display_mode: displayMode,
      p_source_request_id: sourceRequestId,
      p_verdict: decision.verdict,
      p_filter_result: {
        why: decision.why,
        crisis_categories: crisis.categories,
        model: model ? { ...model, name: models.wallCheck } : null,
      },
      p_topic: topic,
    });
    if (error) return mapDbError(error);
    const row = (Array.isArray(data) ? data[0] : data) as { post_id: string; status: string };
    return json(200, { post_id: row.post_id, status: row.status, crisis: decision.verdict === 'self_harm' });
  } catch (e) {
    console.error('[wall-post]', e);
    return fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
});

async function checkRights(userId: string): Promise<Response | null> {
  const { data: p, error } = await admin
    .from('profiles')
    .select('status, posting_paused_until')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!p) return fail(403, 'no_profile', 'Please finish setting up your account.');
  if (p.status === 'banned') return fail(403, 'account_banned', 'This account can no longer post on The Wall.');
  const member = await admin.rpc('has_membership', { p_user: userId });
  if (member.error) throw member.error;
  if (member.data !== true) return membershipRequired();
  if (p.posting_paused_until && Date.parse(p.posting_paused_until) > Date.now()) {
    return paused(p.posting_paused_until);
  }
  // Same window as the database trigger: posts that went live in the last 24 hours.
  const { data: s } = await admin.from('app_settings').select('wall_posts_per_window').maybeSingle();
  const { data: recent, error: rErr } = await admin
    .from('wall_posts')
    .select('published_at')
    .eq('author_id', userId)
    .gt('published_at', new Date(Date.now() - 24 * 3600_000).toISOString())
    .order('published_at');
  if (rErr) throw rErr;
  const cap = (s?.wall_posts_per_window as number | undefined) ?? 2;
  if ((recent?.length ?? 0) >= cap) {
    const next = new Date(Date.parse(recent![0].published_at) + 24 * 3600_000).toISOString();
    return fail(429, 'wall_post_limit', limitMessage(next), { next_post_at: next });
  }
  return null;
}

const membershipRequired = () =>
  fail(402, 'subscription_required', 'Posting on The Wall is part of Shepherd membership.');

const paused = (until: string) =>
  fail(403, 'posting_paused', 'Your posting is paused for now. You can still read, Amen and use Refuge.', { until });

async function runModel(body: string): Promise<ModelAnswer | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await chatJson<ModelAnswer>('wall_check', models.wallCheck, checkMessages(body), checkSchema, 60);
    } catch (e) {
      console.error('[wall-post] check', attempt, e);
      if (e instanceof OpenRouterError && e.status === 0) return null; // no key: hold for review
    }
  }
  return null;
}

// Errors raised by before_wall_post_insert() and create_wall_post().
function mapDbError(error: { message: string; details?: string; hint?: string }) {
  const m = error.message;
  if (m.includes('wall_post_limit')) {
    return fail(429, 'wall_post_limit', limitMessage(error.hint ?? null), { next_post_at: error.hint ?? null });
  }
  if (m.includes('posting_paused')) return paused(error.hint ?? '');
  if (m.includes('subscription_required')) return membershipRequired();
  if (m.includes('account_not_active')) return fail(403, 'account_banned', 'This account can no longer post on The Wall.');
  if (m.includes('guidelines_required')) {
    return fail(403, 'guidelines_required', 'Please read and agree to the Community Guidelines first.');
  }
  if (m.includes('too_many_pending')) {
    return fail(409, 'too_many_pending', 'You have posts waiting for review. Please wait until a moderator has looked at them.');
  }
  if (m.includes('wall_post_too_long')) return fail(400, 'wall_post_too_long', 'Posts can be up to 300 words.');
  if (m.includes('wall_unknown_topic')) return fail(400, 'wall_unknown_topic', 'Please pick one of the listed topics.');
  if (m.includes('Not your request')) return fail(400, 'bad_request', 'That prayer request is not yours.');
  console.error('[wall-post] create_wall_post', error);
  return fail(500, 'server_error', 'Something went wrong. Please try again.');
}
