import { File } from 'expo-file-system';
import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from './supabase';

export type Scripture = { reference: string; content: string };

export type RefugeResult = {
  request_id: string;
  crisis: boolean;
  struggle: string | null;
  scriptures: Scripture[];
  prayer: string;
  share_summary: string | null;
};

export type RefugeQuota = { uses_left: number; daily_limit: number; next_use_at: string | null };

/** Error codes the `refuge` Edge Function returns, with what the member sees. */
export class RefugeError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

async function invokeRefuge(body: { text: string } | { audio_path: string }): Promise<RefugeResult> {
  const { data, error } = await supabase.functions.invoke<RefugeResult>('refuge', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new RefugeError(payload?.error ?? 'server_error', payload?.message ?? FALLBACK_MESSAGE);
    }
    throw new RefugeError('network', "We couldn't reach Shepherd. Check your connection and try again.");
  }
  if (!data) throw new RefugeError('server_error', FALLBACK_MESSAGE);
  return data;
}

export function submitTypedBurden(text: string) {
  return invokeRefuge({ text: text.trim() });
}

/**
 * Uploads the voice note to the private refuge-audio bucket under the member's
 * own folder, then asks the Edge Function to transcribe it. The function
 * deletes the file whether or not it succeeds.
 */
export async function submitVoiceBurden(userId: string, uri: string) {
  const ext = (uri.split('.').pop() ?? 'm4a').toLowerCase();
  const path = `${userId}/${Date.now()}.${ext}`;
  const bytes = await new File(uri).arrayBuffer();
  const { error } = await supabase.storage
    .from('refuge-audio')
    .upload(path, bytes, { contentType: ext === 'm4a' ? 'audio/m4a' : `audio/${ext}`, upsert: false });
  if (error) throw new RefugeError('upload_failed', "We couldn't send your recording. Please try again.");
  try {
    new File(uri).delete(); // the local copy isn't needed once uploaded
  } catch {}
  return invokeRefuge({ audio_path: path });
}

export async function getRefugeQuota(): Promise<RefugeQuota | null> {
  const { data, error } = await supabase.rpc('my_refuge_quota');
  if (error) {
    console.warn('[refuge] quota', error.message);
    return null;
  }
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

export type Delivery = {
  id: string;
  crisis_flag: boolean;
  status: 'delivered' | 'pinging' | 'covered' | 'unanswered' | 'cancelled';
  prayer_text: string | null;
  share_summary: string | null;
  scriptures: Scripture[];
};

/** A request the member made, with its Scripture in rank order. */
export async function loadDelivery(requestId: string): Promise<Delivery | null> {
  const [req, scr] = await Promise.all([
    supabase
      .from('prayer_requests')
      .select('id, crisis_flag, status, prayer_text, share_summary')
      .eq('id', requestId)
      .maybeSingle(),
    supabase
      .from('prayer_request_scriptures')
      .select('rank, scripture_passages(reference, content)')
      .eq('request_id', requestId)
      .order('rank'),
  ]);
  if (req.error) throw req.error;
  if (scr.error) throw scr.error;
  if (!req.data) return null;
  const scriptures = (scr.data ?? [])
    .map((r) => r.scripture_passages as unknown as Scripture | null)
    .filter((s): s is Scripture => !!s);
  return { ...(req.data as Omit<Delivery, 'scriptures'>), scriptures };
}

/** "Amen / Save to My Prayers": a snapshot that survives the request being deleted. */
export async function savePrayer(userId: string, d: Delivery) {
  const { error } = await supabase.from('saved_prayers').upsert(
    { user_id: userId, request_id: d.id, prayer_text: d.prayer_text ?? '', scriptures: d.scriptures },
    { onConflict: 'user_id,request_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

export async function isPrayerSaved(requestId: string) {
  const { count } = await supabase
    .from('saved_prayers')
    .select('id', { count: 'exact', head: true })
    .eq('request_id', requestId);
  return (count ?? 0) > 0;
}

export function formatNextUse(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
