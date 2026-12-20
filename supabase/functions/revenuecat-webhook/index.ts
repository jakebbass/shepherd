// revenuecat-webhook: keeps profiles.entitlement_* in step with RevenueCat.
//
// Two callers:
//   1. RevenueCat webhooks. POST with the Authorization header set in the
//      RevenueCat dashboard (secret REVENUECAT_WEBHOOK_AUTH). Every event is
//      handled the same way: for each Shepherd user id in it (app_user_id,
//      original_app_user_id, aliases, transfer ids) fetch the subscriber from
//      RevenueCat and write what it says now. That copes with events that
//      arrive late, twice or out of order, which RevenueCat says can happen.
//   2. The app, right after a purchase or restore, so access opens without
//      waiting for the webhook. POST with the member's access token; only the
//      caller's own row is synced.
//
// 200 { synced: n } / 200 { synced: n, entitlement_active } for the app.
// Errors: { error, message }  401 unauthorized, 500 sync_failed (RevenueCat
// retries webhooks that don't get a 200, about 5 times over 80 minutes).
//
// Secrets: REVENUECAT_WEBHOOK_AUTH (any long random string, also typed into
// the RevenueCat webhook settings), REVENUECAT_SECRET_API_KEY (sk_..., REST
// API v1), optional REVENUECAT_ENTITLEMENT_ID (default "member").
//
// The app logs in to RevenueCat with the Supabase user id, so RevenueCat's
// app_user_id is profiles.id. Anonymous RevenueCat ids are ignored.
//
// Deploy with --no-verify-jwt: RevenueCat doesn't send a Supabase token.

import { createClient } from 'npm:@supabase/supabase-js@2';

import { entitlementFromSubscriber, sameSecret, type SubscriberResponse, userIdsFromEvent } from './entitlement.ts';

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

const WEBHOOK_AUTH = Deno.env.get('REVENUECAT_WEBHOOK_AUTH') ?? '';
const API_KEY = Deno.env.get('REVENUECAT_SECRET_API_KEY') ?? '';
const ENTITLEMENT = Deno.env.get('REVENUECAT_ENTITLEMENT_ID') || 'member';

async function fetchSubscriber(userId: string): Promise<SubscriberResponse> {
  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`RevenueCat ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return await res.json();
}

/** Writes the current entitlement for one member. Returns it, or null if no such profile. */
async function sync(userId: string) {
  const row = entitlementFromSubscriber(await fetchSubscriber(userId), ENTITLEMENT);
  const { data, error } = await admin
    .from('profiles')
    .update({ ...row, entitlement_synced_at: new Date().toISOString() })
    .eq('id', userId)
    .select('id');
  if (error) throw new Error(`update ${userId}: ${error.message}`);
  return data && data.length ? row : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');
  if (!API_KEY) {
    console.error('[revenuecat] REVENUECAT_SECRET_API_KEY is not set');
    return fail(500, 'sync_failed', 'Memberships are not set up yet.');
  }

  const authHeader = req.headers.get('Authorization') ?? '';

  // 1. RevenueCat webhook.
  if (sameSecret(authHeader, WEBHOOK_AUTH)) {
    let body: { event?: Record<string, unknown> };
    try {
      body = await req.json();
    } catch {
      return fail(400, 'bad_request', 'Body must be JSON.');
    }
    const ids = userIdsFromEvent(body.event);
    try {
      let synced = 0;
      for (const id of ids) if (await sync(id)) synced++;
      console.log('[revenuecat]', body.event?.type, body.event?.id, `synced ${synced}/${ids.length}`);
      return json(200, { synced });
    } catch (e) {
      console.error('[revenuecat] webhook', body.event?.type, body.event?.id, e);
      return fail(500, 'sync_failed', 'Could not sync; RevenueCat will retry.');
    }
  }

  // 2. The app, for the signed-in member.
  const token = authHeader.replace(/^Bearer\s+/i, '');
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = auth?.user;
  if (!user) {
    // Most likely a RevenueCat call whose Authorization header doesn't match.
    // Logs lengths only, never the values.
    console.warn('[revenuecat] 401', {
      webhook_secret_set: !!WEBHOOK_AUTH.trim(),
      header_length: authHeader.trim().length,
      secret_length: WEBHOOK_AUTH.trim().length,
      header_has_bearer: /^Bearer\s/i.test(authHeader.trim()),
    });
    return fail(401, 'unauthorized', 'Please sign in again.');
  }
  try {
    const row = await sync(user.id);
    return json(200, { synced: row ? 1 : 0, entitlement_active: row?.entitlement_active ?? false });
  } catch (e) {
    console.error('[revenuecat] app sync', user.id, e);
    return fail(500, 'sync_failed', 'Could not check your membership just now.');
  }
});
