// send-push: drains the push outbox (private.push_outbox) through the Expo push service.
//
// Called by the database right after a ping or request update commits (pg_net),
// and every 20 seconds by pg_cron while anything is still waiting. The database
// sends the shared secret from Vault (`push_kick_secret`) in `x-push-secret`;
// the function compares it to its own PUSH_KICK_SECRET and refuses anything
// else. Deploy with `supabase functions deploy send-push --no-verify-jwt`
// (the secret replaces JWT checks, since pg_net has no user JWT).
//
// Push text never includes the request itself. Lock screens are visible to
// anyone nearby, so the summary is shown only inside the app.
import { createClient } from 'jsr:@supabase/supabase-js@2';

type Claimed = {
  outbox_id: number;
  kind: 'ping' | 'covered' | 'prayed' | 'unanswered' | 'moderation';
  expo_token: string;
  ping_id: string | null;
  request_id: string | null;
  ping_expires_at: string | null;
  accepted_count: number | null;
  prayed_count: number | null;
  detail: string | null; // moderation: 'new:<count>', '12h' or '20h'
};

type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, string>;
  sound?: 'default' | null;
  priority?: 'default' | 'normal' | 'high';
  ttl?: number;
  channelId?: string;
};

type ExpoTicket =
  | { status: 'ok'; id: string }
  | { status: 'error'; message: string; details?: { error?: string; expoPushToken?: string } };

const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const CHUNK = 100; // Expo accepts up to 100 messages per request
const MAX_ROUNDS = 10;

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

function messageFor(row: Claimed): ExpoMessage {
  switch (row.kind) {
    case 'ping': {
      const secondsLeft = row.ping_expires_at
        ? Math.max(10, Math.floor((Date.parse(row.ping_expires_at) - Date.now()) / 1000))
        : 180;
      return {
        to: row.expo_token,
        title: 'Prayer Request Received',
        body: 'A brother or sister in Christ needs prayer.',
        data: { type: 'ping', pingId: row.ping_id! },
        sound: 'default',
        priority: 'high',
        ttl: secondsLeft, // useless once the 3-minute window closes
        channelId: 'default',
      };
    }
    case 'covered': {
      const n = row.accepted_count ?? 1;
      return {
        to: row.expo_token,
        title: 'You are not alone',
        body:
          n === 1
            ? 'A brother or sister in Christ has committed to pray for you.'
            : `${n} intercessors have committed to pray for you right now.`,
        data: { type: 'request', requestId: row.request_id! },
        sound: 'default',
        channelId: 'default',
      };
    }
    case 'prayed':
      return {
        to: row.expo_token,
        title: 'Someone prayed for you',
        body: 'A brother or sister in Christ has prayed for you.',
        data: { type: 'request', requestId: row.request_id! },
        sound: null,
        channelId: 'default',
      };
    case 'moderation': {
      // Never includes the post itself (lock screens).
      const n = Number(row.detail?.startsWith('new:') ? row.detail.slice(4) : 0) || 1;
      const body =
        row.detail === '20h'
          ? 'A Wall report has waited 20 hours. Please review it today.'
          : row.detail === '12h'
            ? 'A Wall report has waited 12 hours.'
            : n === 1
              ? '1 new Wall report to review.'
              : `${n} new Wall reports to review.`;
      return {
        to: row.expo_token,
        title: 'Moderation',
        body,
        data: { type: 'moderation' },
        sound: 'default',
        channelId: 'default',
      };
    }
    case 'unanswered':
      return {
        to: row.expo_token,
        title: 'No one was free just now',
        body: 'No intercessors were available this time. He hears you (1 John 5:14). You can ask again later.',
        data: { type: 'request', requestId: row.request_id! },
        sound: null,
        channelId: 'default',
      };
  }
}

async function sendChunk(rows: Claimed[]) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN'); // only if "enhanced push security" is on at expo.dev
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(EXPO_SEND_URL, { method: 'POST', headers, body: JSON.stringify(rows.map(messageFor)) });
  if (!res.ok) throw new Error(`Expo ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { data } = (await res.json()) as { data: ExpoTicket[] };
  return data;
}

async function drainOnce(): Promise<number> {
  const { data, error } = await admin.rpc('claim_push_batch', { p_limit: CHUNK });
  if (error) throw new Error(`claim_push_batch: ${error.message}`);
  const rows = (data ?? []) as Claimed[];
  if (rows.length === 0) return 0;

  const sent = new Set<number>();
  const failed = new Set<number>();
  const dead: string[] = [];
  let lastError: string | null = null;

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    try {
      const tickets = await sendChunk(chunk);
      chunk.forEach((row, j) => {
        const t = tickets[j];
        if (t?.status === 'ok') {
          sent.add(row.outbox_id);
        } else if (t?.details?.error === 'DeviceNotRegistered') {
          dead.push(row.expo_token);
          failed.add(row.outbox_id); // another of their phones may still succeed
        } else {
          lastError = t ? `${t.details?.error ?? 'error'}: ${t.message}` : 'no ticket';
          failed.add(row.outbox_id);
        }
      });
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      chunk.forEach((row) => failed.add(row.outbox_id));
    }
  }

  // A notification counts as sent if it reached at least one of the member's phones.
  // Rows that only reached dead tokens are retried; the next claim drops them as no_device.
  const { error: finishError } = await admin.rpc('finish_push', {
    p_sent: [...sent],
    p_failed: [...failed].filter((id) => !sent.has(id)),
    p_error: lastError ?? (dead.length ? 'DeviceNotRegistered' : null),
    p_dead_tokens: dead,
  });
  if (finishError) throw new Error(`finish_push: ${finishError.message}`);
  if (lastError) console.warn('[send-push]', lastError);
  return rows.length;
}

const KICK_SECRET = Deno.env.get('PUSH_KICK_SECRET') ?? '';

/** Constant-time comparison so the secret can't be guessed byte by byte from timing. */
function sameSecret(given: string | null) {
  if (!given || !KICK_SECRET) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(KICK_SECRET);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!KICK_SECRET) {
    console.error('[send-push] PUSH_KICK_SECRET is not set');
    return Response.json({ error: 'not configured' }, { status: 500 });
  }
  if (!sameSecret(req.headers.get('x-push-secret'))) return new Response('Unauthorized', { status: 401 });
  let total = 0;
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const n = await drainOnce();
      total += n;
      if (n < CHUNK) break;
    }
    return Response.json({ sent: total });
  } catch (e) {
    console.error('[send-push]', e);
    return Response.json({ error: 'push failed' }, { status: 500 });
  }
});
