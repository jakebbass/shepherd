// Anonymous intercessor pings. Everything goes through the SECURITY DEFINER
// RPCs in the database (see supabase/README.md), so intercessors never learn
// who asked, and requesters never learn who answered.
import { useCallback, useEffect, useState } from 'react';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Intercessor side
// ---------------------------------------------------------------------------

export type PingStatus = 'pinged' | 'accepted' | 'passed' | 'expired' | 'closed' | 'prayed';

export type MyPing = {
  ping_id: string;
  status: PingStatus;
  pinged_at: string;
  expires_at: string;
  share_summary: string | null;
  struggle: string | null;
  request_open: boolean;
  /** Only after "I Will Pray". */
  scriptures: { reference: string; content: string }[] | null;
};

export async function getMyPings(includeClosed = false): Promise<MyPing[]> {
  const { data, error } = await supabase.rpc('get_my_pings', { p_include_closed: includeClosed });
  if (error) throw new Error(error.message);
  return (data ?? []) as MyPing[];
}

/** A ping the intercessor can still answer: waiting, and inside its 3-minute window. */
export function isAnswerable(p: MyPing, now = Date.now()) {
  return p.status === 'pinged' && p.request_open && Date.parse(p.expires_at) > now;
}

/** "I Will Pray". false means the window closed or enough others already committed. */
export async function acceptPing(pingId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('accept_ping', { p_ping_id: pingId });
  if (error) throw new Error(error.message);
  return data === true;
}

/** "Pass". The requester is never told. */
export async function passPing(pingId: string) {
  const { error } = await supabase.rpc('pass_ping', { p_ping_id: pingId });
  if (error) throw new Error(error.message);
}

/** "I Have Prayed". Lets the requester know someone prayed. */
export async function markPrayed(pingId: string) {
  const { error } = await supabase.rpc('mark_prayed', { p_ping_id: pingId });
  if (error) throw new Error(error.message);
}

export type ReportReason = 'hurtful' | 'sexual' | 'threat' | 'spam' | 'danger' | 'false_teaching' | 'other';

/** Same order and wording as the Wall report sheet (moderation spec). */
export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'hurtful', label: 'Hurtful, hateful or bullying' },
  { value: 'sexual', label: 'Sexual or inappropriate' },
  { value: 'threat', label: 'Threat or violence' },
  { value: 'spam', label: 'Spam, selling or links' },
  { value: 'danger', label: 'Someone may be in danger' },
  { value: 'false_teaching', label: 'Not backed by Scripture' },
  { value: 'other', label: 'Something else' },
];

/** Report an abusive request. Also passes the ping. */
export async function reportPing(pingId: string, reason: ReportReason, note?: string) {
  const { error } = await supabase.rpc('report_ping', { p_ping_id: pingId, p_reason: reason, p_note: note ?? null });
  if (error) throw new Error(error.message);
}

export async function setAvailableToPray(userId: string, available: boolean) {
  const { error } = await supabase.from('profiles').update({ is_available_to_pray: available }).eq('id', userId);
  if (error) throw new Error(error.message);
}

/**
 * The member's open pings, kept fresh: reloads when a new ping row arrives
 * over Realtime (RLS limits that to their own rows) and every few seconds
 * while something is open, so closed requests drop off.
 */
export function useMyPings(userId: string | undefined) {
  const [pings, setPings] = useState<MyPing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    if (!userId) return;
    try {
      setPings(await getMyPings(false));
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    getMyPings(false)
      .then((p) => live && setPings(p))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    const channel = supabase
      .channel(`pings:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pings', filter: `intercessor_id=eq.${userId}` },
        () => reload(),
      )
      .subscribe();
    return () => {
      live = false;
      supabase.removeChannel(channel);
    };
  }, [userId, reload]);

  // Realtime only tells us about our own ping rows. When someone else's accept
  // closes the request, our row changes too (status 'closed'), but a poll keeps
  // the countdown honest if the socket drops.
  const hasOpen = pings.some((p) => p.status === 'pinged');
  useEffect(() => {
    if (!hasOpen) return;
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [hasOpen, reload]);

  return { pings, loading, error, reload };
}

// ---------------------------------------------------------------------------
// Requester side
// ---------------------------------------------------------------------------

export type RequestStatus = 'delivered' | 'pinging' | 'covered' | 'unanswered' | 'cancelled';

export type MyRequest = {
  id: string;
  status: RequestStatus;
  crisis_flag: boolean;
  share_summary: string | null;
  summary_approved_at: string | null;
  accepted_count: number;
  prayed_count: number;
  batch_count: number;
  current_batch_expires_at: string | null;
};

const REQUEST_COLUMNS =
  'id, status, crisis_flag, share_summary, summary_approved_at, accepted_count, prayed_count, batch_count, current_batch_expires_at';

export const SUMMARY_MAX = 280;

async function fetchRequest(requestId: string) {
  const { data, error } = await supabase
    .from('prayer_requests')
    .select(REQUEST_COLUMNS)
    .eq('id', requestId)
    .maybeSingle();
  return { data: (data as MyRequest | null) ?? null, error };
}

/** The requester's own request, live over Realtime (RLS: own row only). */
export function useMyRequest(requestId: string | undefined) {
  const [request, setRequest] = useState<MyRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const reload = useCallback(async () => {
    if (!requestId) return;
    const { data, error: e } = await fetchRequest(requestId);
    if (e) setError(e.message);
    else setRequest(data);
    setLoading(false);
  }, [requestId]);

  useEffect(() => {
    if (!requestId) return;
    let live = true;
    fetchRequest(requestId).then(({ data, error: e }) => {
      if (!live) return;
      if (e) setError(e.message);
      else setRequest(data);
      setLoading(false);
    });
    const channel = supabase
      .channel(`request:${requestId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'prayer_requests', filter: `id=eq.${requestId}` },
        (payload) => setRequest((prev) => (prev ? { ...prev, ...(payload.new as Partial<MyRequest>) } : prev)),
      )
      .subscribe();
    return () => {
      live = false;
      supabase.removeChannel(channel);
    };
  }, [requestId]);

  // Backup poll while pinging, in case the socket drops.
  const pinging = request?.status === 'pinging';
  useEffect(() => {
    if (!pinging) return;
    const t = setInterval(reload, 20000);
    return () => clearInterval(t);
  }, [pinging, reload]);

  return { request, loading, error, reload };
}

/** Friendly text for the errors request_intercessors raises. */
export function requestErrorMessage(message: string) {
  if (message.includes('ping_limit')) return 'You have asked for intercessors 3 times today. Please try again tomorrow.';
  if (message.includes('crisis_hotline_only'))
    return 'Please call 911 or text 988 now. They can help right away.';
  if (message.includes('subscription_required')) return 'Asking intercessors needs an active membership.';
  if (message.includes('Already sent')) return 'This request was already sent.';
  if (message.includes('Summary must be')) return `Please write 1 to ${SUMMARY_MAX} characters.`;
  return 'Something went wrong. Please try again.';
}

/** "Ping Intercessors": sends the approved summary to the first group. Returns how many were pinged. */
export async function requestIntercessors(requestId: string, summary: string): Promise<number> {
  const { data, error } = await supabase.rpc('request_intercessors', {
    p_request_id: requestId,
    p_share_summary: summary.trim(),
  });
  if (error) throw new Error(requestErrorMessage(error.message));
  return (data as number) ?? 0;
}

export async function cancelIntercessorRequest(requestId: string) {
  const { error } = await supabase.rpc('cancel_intercessor_request', { p_request_id: requestId });
  if (error) throw new Error('Could not stop the request. Please try again.');
}
