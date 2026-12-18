// Refuge (Psalm 46:1): a member speaks or types a burden and receives WEB
// Scripture and a Holy Spirit-focused prayer.
//
//   POST /functions/v1/refuge   Authorization: Bearer <member's access token>
//   body: { "text": "..." }                      typed burden, or
//         { "audio_path": "<user_id>/<file>.m4a" } voice note already uploaded
//                                                  to the private refuge-audio bucket
//
// Order matters. Nothing is transcribed, sent to a model or stored until the
// member has health-data consent and is under the daily limit:
//   1. who is calling (their access token)
//   2. not banned, has_health_consent(), then refuge_begin() claims one of the
//      day's uses atomically (5 a day, app_settings); released if anything fails
//   3. voice: download, transcribe (gpt-4o-mini-transcribe), delete the audio
//   4. crisis check: keyword screen + triage model (also picks the struggle);
//      if the triage model can't be reached, the request is treated as crisis.
//      Decided by Jake 2026-12-18: a crisis gets 911/988 only, so it stops
//      here (no Scripture, no prayer, never pinged)
//   5. embed the burden, match_scriptures() over the vetted WEB library
//   6. prayer (Claude Haiku 5.5) checked for length and verbatim quotes
//   7. fill in the claimed prayer_requests row + prayer_request_scriptures
//
// Secrets: OPENROUTER_API_KEY (required). SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by Supabase. Optional model overrides:
// REFUGE_PRAYER_MODEL, REFUGE_TRIAGE_MODEL, REFUGE_TRANSCRIBE_MODEL, REFUGE_EMBED_MODEL.
//
// POST { "warm": true } (no sign-in needed) embeds any active Scripture
// passage that has no embedding yet, e.g. right after new passages are added
// by SQL. A no-op once the library is complete.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';

import { screenForCrisis } from '../_shared/crisis.ts';
import { chatJson, embed, embedMany, models, OpenRouterError, transcribe } from '../_shared/openrouter.ts';
import {
  checkPrayer,
  cleanSummary,
  FALLBACK_PRAYER,
  type Passage,
  prayerMessages,
  prayerSchema,
  type Struggle,
  triageMessages,
  triageSchema,
} from './prompt.ts';

const BUCKET = 'refuge-audio';
const MAX_BURDEN_CHARS = 5000; // prayer_requests.burden_text check
const SCRIPTURES_SHOWN = 2; // V1 spec: 1-3 passages; flow A shows the top 2
const AUDIO_FORMATS: Record<string, string> = { m4a: 'm4a', mp4: 'm4a', aac: 'aac', mp3: 'mp3', wav: 'wav', webm: 'webm' };

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const fail = (status: number, error: string, message: string) => json(status, { error, message });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');

  let body: { text?: unknown; audio_path?: unknown; warm?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(400, 'bad_request', 'Body must be JSON.');
  }

  if (body.warm === true) {
    try {
      return json(200, { embedded: await embedMissingPassages() });
    } catch (e) {
      console.error('[refuge] warm', e);
      return fail(500, 'server_error', String((e as Error).message ?? e).slice(0, 300));
    }
  }

  // 1. Who is calling.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = auth.user;
  if (!user) return fail(401, 'unauthorized', 'Please sign in again.');
  const typed = typeof body.text === 'string' ? body.text.trim() : '';
  const audioPath = typeof body.audio_path === 'string' ? body.audio_path : '';
  if (!!typed === !!audioPath) return fail(400, 'bad_request', 'Send either text or audio_path.');
  if (audioPath && !audioPath.startsWith(`${user.id}/`)) return fail(403, 'forbidden', 'That recording is not yours.');

  // 2. Allowed to use Refuge right now? Checked before any data is processed.
  let requestId: string | null = null;
  let delivered = false;
  try {
    const gate = await checkGate(user.id);
    if (gate) {
      if (audioPath) await removeAudio(audioPath);
      return gate;
    }
    const claim = await admin.rpc('refuge_begin', { p_user: user.id, p_mode: audioPath ? 'voice' : 'text' });
    if (claim.error) {
      if (audioPath) await removeAudio(audioPath);
      if (claim.error.message.includes('refuge_limit')) return limitReached();
      if (claim.error.message.includes('subscription_required')) return membershipRequired();
      throw claim.error;
    }
    requestId = claim.data as string;

    // 3. Burden text.
    let burden = typed;
    if (audioPath) {
      try {
        burden = await transcribeAndDelete(audioPath);
      } catch (e) {
        console.error('[refuge] transcription', e);
        return fail(502, 'transcription_failed', "We couldn't hear that recording. Please try again or type your burden.");
      }
      if (!burden) return fail(422, 'empty_transcript', "We couldn't make out any words. Please try again or type your burden.");
    }
    if (burden.length < 3) return fail(400, 'too_short', 'Please share a little more.');
    if (burden.length > MAX_BURDEN_CHARS) burden = burden.slice(0, MAX_BURDEN_CHARS);

    // 4. Crisis check, then struggle.
    const struggles = await loadStruggles();
    const screen = screenForCrisis(burden);
    let crisis = screen.crisis;
    let struggle: string | null = null;
    const triage = await runTriage(burden, struggles);
    if (triage) {
      crisis = crisis || triage.crisis === true;
      struggle = struggles.some((s) => s.slug === triage.struggle) ? triage.struggle : null;
    } else {
      // Fail safe: the keyword screen can miss crisis wording it doesn't know,
      // so without the model's check we show 911/988.
      crisis = true;
    }

    if (crisis) {
      // 911/988 only: no Scripture, no prayer, nothing for intercessors.
      const { error } = await admin
        .from('prayer_requests')
        .update({ burden_text: burden, crisis_flag: true, struggle_slug: struggle })
        .eq('id', requestId);
      if (error) throw error;
      delivered = true;
      return json(200, { request_id: requestId, crisis: true, struggle, scriptures: [], prayer: null, share_summary: null });
    }

    // 5. Scripture from the vetted WEB library.
    let passages = await findScripture(burden, struggle);
    if (passages.length === 0 && (await embedMissingPassages()) > 0) {
      // Passages were added by SQL without embeddings; they have them now.
      passages = await findScripture(burden, struggle);
    }
    if (passages.length === 0) {
      return fail(503, 'scripture_library_empty', 'Refuge is not ready yet: the Scripture library is still being prepared.');
    }

    // 6. Prayer.
    const { prayer, summary, model } = await writePrayer(burden, passages);

    // 7. Fill in the claimed request and return.
    const { data: row, error } = await admin
      .from('prayer_requests')
      .update({
        burden_text: burden,
        struggle_slug: struggle,
        prayer_text: prayer,
        model,
        // AI draft only. The member reviews and approves it before any ping
        // (request_intercessors sets summary_approved_at).
        share_summary: summary,
      })
      .eq('id', requestId)
      .select('id, created_at')
      .single();
    if (error) throw error;

    const { error: sErr } = await admin.from('prayer_request_scriptures').insert(
      passages.map((p, i) => ({ request_id: row.id, passage_id: p.id, rank: i + 1, similarity: p.similarity })),
    );
    if (sErr) throw sErr;
    delivered = true;

    return json(200, {
      request_id: row.id,
      created_at: row.created_at,
      crisis: false,
      struggle,
      scriptures: passages.map(({ reference, content }) => ({ reference, content })),
      prayer,
      share_summary: summary,
    });
  } catch (e) {
    console.error('[refuge]', e);
    if (audioPath) await removeAudio(audioPath);
    if (e instanceof OpenRouterError && e.status === 0) {
      return fail(503, 'not_configured', 'Refuge is not set up yet. Please try again later.');
    }
    return fail(500, 'server_error', 'Something went wrong. Please try again.');
  } finally {
    // A failed attempt doesn't use up one of the member's daily uses.
    if (requestId && !delivered) {
      const { error } = await admin.from('prayer_requests').delete().eq('id', requestId);
      if (error) console.error('[refuge] could not release claimed use', requestId, error.message);
    }
  }
});

const membershipRequired = () =>
  fail(402, 'subscription_required', 'Refuge is part of Shepherd membership.');

const limitReached = () =>
  fail(429, 'refuge_limit', "You've reached today's Refuge limit. You can come back tomorrow.");

async function checkGate(userId: string): Promise<Response | null> {
  // The limit is also checked here so a member at the limit is told before
  // anything else; refuge_begin() is what enforces it.
  const [profile, consent, quota, member] = await Promise.all([
    admin.from('profiles').select('status').eq('id', userId).maybeSingle(),
    admin.rpc('has_health_consent', { p_user_id: userId }),
    admin.rpc('refuge_quota_ok', { p_user: userId }),
    admin.rpc('has_membership', { p_user: userId }),
  ]);
  if (profile.error) throw profile.error;
  if (consent.error) throw consent.error;
  if (quota.error) throw quota.error;
  if (member.error) throw member.error;
  if (!profile.data) return fail(403, 'no_profile', 'Please finish setting up your account.');
  if (profile.data.status === 'banned') return fail(403, 'account_banned', 'This account can no longer use Shepherd.');
  if (member.data !== true) return membershipRequired();
  if (consent.data !== true) {
    return fail(403, 'health_consent_required', 'Refuge needs your permission to handle health information first.');
  }
  if (quota.data !== true) return limitReached();
  return null;
}

async function transcribeAndDelete(path: string): Promise<string> {
  try {
    const { data, error } = await admin.storage.from(BUCKET).download(path);
    if (error) throw error;
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const format = AUDIO_FORMATS[ext] ?? 'm4a';
    const audio = encodeBase64(new Uint8Array(await data.arrayBuffer()));
    return (await transcribe(audio, format)).replace(/\s+/g, ' ').trim();
  } finally {
    // Voice notes are never kept, whatever happened above.
    await removeAudio(path);
  }
}

async function removeAudio(path: string) {
  const { error } = await admin.storage.from(BUCKET).remove([path]);
  if (error) console.error('[refuge] could not delete audio', path, error.message);
}

async function loadStruggles(): Promise<Struggle[]> {
  const { data, error } = await admin.from('struggles').select('slug, label').order('sort_order');
  if (error) throw error;
  return data ?? [];
}

async function findScripture(burden: string, struggle: string | null): Promise<Passage[]> {
  const embedding = await embed(burden);
  const match = async (filter: string | null) => {
    const { data, error } = await admin.rpc('match_scriptures', {
      query_embedding: JSON.stringify(embedding),
      match_count: SCRIPTURES_SHOWN,
      struggle: filter,
    });
    if (error) throw error;
    return (data ?? []) as Passage[];
  };
  let found = struggle ? await match(struggle) : [];
  if (found.length < SCRIPTURES_SHOWN) {
    // Too few passages tagged for this struggle: fill from the whole library.
    const more = await match(null);
    found = [...found, ...more.filter((m) => !found.some((f) => f.id === m.id))].slice(0, SCRIPTURES_SHOWN);
  }
  return found;
}

async function runTriage(burden: string, struggles: Struggle[]) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await chatJson<{ crisis: boolean; struggle: string | null }>(
        'triage', models.triage, triageMessages(burden, struggles), triageSchema, 60);
    } catch (e) {
      console.error('[refuge] triage', attempt, e);
      if (e instanceof OpenRouterError && e.status === 0) throw e; // no key
    }
  }
  return null;
}

/** Embeds active passages that have no embedding yet. Returns how many. */
async function embedMissingPassages(): Promise<number> {
  const { data, error } = await admin
    .from('scripture_passages')
    .select('id, reference, content, passage_struggles(struggles(label))')
    .eq('is_active', true)
    .is('embedding', null)
    .limit(200);
  if (error) throw error;
  if (!data?.length) return 0;
  // Same text shape as the passage's struggles + reference + verse text, so a
  // burden like "I can't stop worrying" lands near passages tagged Anxiety.
  const inputs = data.map((p) => {
    const labels = ((p.passage_struggles ?? []) as unknown as { struggles: { label: string } | null }[])
      .map((t) => t.struggles?.label)
      .filter(Boolean)
      .join(', ');
    return `${labels ? `${labels}. ` : ''}${p.reference}: ${p.content}`;
  });
  const vectors = await embedMany(inputs);
  for (let i = 0; i < data.length; i++) {
    const { error: uErr } = await admin
      .from('scripture_passages')
      .update({ embedding: JSON.stringify(vectors[i]) })
      .eq('id', data[i].id);
    if (uErr) throw uErr;
  }
  return data.length;
}

async function writePrayer(burden: string, passages: Passage[]) {
  let note: string | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const out = await chatJson<{ prayer: string; share_summary: string }>(
        'prayer', models.prayer, prayerMessages(burden, passages, note), prayerSchema, 600);
      const prayer = String(out.prayer ?? '').trim();
      const check = checkPrayer(prayer, passages);
      if (check.ok) return { prayer, summary: cleanSummary(out.share_summary), model: models.prayer };
      note = check.reason;
      console.warn('[refuge] prayer rejected', attempt, check.reason);
    } catch (e) {
      console.error('[refuge] prayer', attempt, e);
      if (e instanceof OpenRouterError && e.status === 0) throw e; // no key: nothing to retry
    }
  }
  // The member still gets Scripture and a prayer.
  return { prayer: FALLBACK_PRAYER, summary: null, model: 'fallback' };
}
