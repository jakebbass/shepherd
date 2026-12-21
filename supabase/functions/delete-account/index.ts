// delete-account: in-app account deletion (App Store Review Guideline 5.1.1(v)).
//
//   POST /functions/v1/delete-account   Authorization: Bearer <member's access token>
//   body: { "keep_wall_posts": false,                default: remove every Wall post
//           "apple_authorization_code": "..." }      iOS members who signed in with Apple
//
// 200 { deleted: true, apple: "revoked" | "not_configured" | "failed" | "not_apple" }
// Errors: { error, message }  401 unauthorized, 400 bad_request, 500 delete_failed
//
// Order:
//   1. who is calling (works for banned members too: Apple requires deletion
//      for everyone, and a ban has already removed their posts)
//   2. record the Wall choice on the profile (banned members: always remove).
//      keep_wall_posts = true keeps their live posts with the anonymous label
//      and no link to any account (before_profile_delete trigger).
//   3. delete Refuge voice notes in storage (refuge-audio/<user id>/...).
//      Storage files don't cascade from the database, so this goes through
//      the Storage API. Normally empty: audio is deleted after transcription.
//   4. delete push tokens, so this phone stops getting pushes at once
//   5. revoke Sign in with Apple tokens when the app sent a code (apple.ts)
//   6. delete the auth user. Everything else cascades from auth.users ->
//      profiles: Refuge requests, prayers, Scripture matches, saved prayers,
//      health-data consents, pings, Amens, reports they made, blocks, notices,
//      queued pushes. The moderation log keeps its rows with the member link
//      set to null.
//
// Deploy with --no-verify-jwt: the function checks the member's token itself.

import { createClient } from 'npm:@supabase/supabase-js@2';

import { revokeAppleTokens } from './apple.ts';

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

const AUDIO_BUCKET = 'refuge-audio';
const SORRY = 'We could not delete your account just now. Please try again, or email support@truthshepherd.com.';

/** Every file under refuge-audio/<userId>/ (subfolders included). */
async function listAudio(prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await admin.storage.from(AUDIO_BUCKET).list(prefix, { limit: 100, offset });
    if (error) throw new Error(`list ${prefix}: ${error.message}`);
    for (const item of data ?? []) {
      const path = `${prefix}/${item.name}`;
      // Folders come back without an id.
      if (item.id) paths.push(path);
      else paths.push(...(await listAudio(path)));
    }
    if (!data || data.length < 100) return paths;
  }
}

async function deleteAudio(userId: string) {
  const paths = await listAudio(userId);
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await admin.storage.from(AUDIO_BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw new Error(`remove audio: ${error.message}`);
  }
  return paths.length;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');

  // 1. Who is calling.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = auth.user;
  if (!user) return fail(401, 'unauthorized', 'Please sign in again.');

  let input: Record<string, unknown> = {};
  try {
    const text = await req.text();
    input = text ? JSON.parse(text) : {};
  } catch {
    return fail(400, 'bad_request', 'Send JSON.');
  }
  if (input.keep_wall_posts !== undefined && typeof input.keep_wall_posts !== 'boolean') {
    return fail(400, 'bad_request', 'keep_wall_posts must be true or false.');
  }
  const appleCode = typeof input.apple_authorization_code === 'string' ? input.apple_authorization_code : null;

  try {
    // 2. Wall choice. Banned members' posts were already removed; never keep any.
    const { data: profile } = await admin.from('profiles').select('status').eq('id', user.id).maybeSingle();
    const keep = input.keep_wall_posts === true && profile?.status !== 'banned';
    if (profile) {
      const { error } = await admin.from('profiles').update({ keep_wall_posts_on_delete: keep }).eq('id', user.id);
      if (error) throw new Error(`profile: ${error.message}`);
    }

    // 3. Voice notes.
    const audioDeleted = await deleteAudio(user.id);

    // 4. Push tokens.
    const { error: tokenError } = await admin.from('push_tokens').delete().eq('user_id', user.id);
    if (tokenError) throw new Error(`push tokens: ${tokenError.message}`);

    // 5. Sign in with Apple. A failure here doesn't stop the deletion: the
    // member asked to be deleted, and their Shepherd data goes either way.
    const usesApple = (user.identities ?? []).some((i) => i.provider === 'apple') || user.app_metadata?.provider === 'apple';
    const apple = !usesApple ? 'not_apple' : appleCode ? await revokeAppleTokens(appleCode) : 'failed';
    if (usesApple && apple !== 'revoked') console.warn('[delete-account] Apple tokens not revoked:', apple);

    // 6. The account itself. Everything else cascades.
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) throw new Error(`deleteUser: ${deleteError.message}`);

    console.log(`[delete-account] deleted (kept posts: ${keep}, audio files: ${audioDeleted}, apple: ${apple})`);
    return json(200, { deleted: true, apple });
  } catch (e) {
    console.error('[delete-account]', e instanceof Error ? e.message : e);
    return fail(500, 'delete_failed', SORRY);
  }
});
