import { FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from './supabase';

// The Wall (V1 spec Screen 1 + moderation spec). Members only ever see other
// members' posts through get_wall_feed(), which never returns an author id.
// Report and block work by post id on the server.

export type WallCategory = 'testimony' | 'scripture' | 'answered_prayer';
export type DisplayMode = 'anonymous' | 'first_name';
export type ReportReason = 'hurtful' | 'sexual' | 'threat' | 'spam' | 'danger' | 'false_teaching' | 'other';
export type ModerationAction = 'keep' | 'remove' | 'remove_and_pause' | 'ban';

export const CATEGORIES: { value: WallCategory; label: string }[] = [
  { value: 'testimony', label: 'Testimony' },
  { value: 'scripture', label: 'Scripture' },
  { value: 'answered_prayer', label: 'Answered Prayer' },
];
export const categoryLabel = (c: WallCategory) => CATEGORIES.find((x) => x.value === c)?.label ?? c;

/** Report sheet reasons (moderation spec S2), in order. */
export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'hurtful', label: 'Hurtful, hateful or bullying' },
  { value: 'sexual', label: 'Sexual or inappropriate' },
  { value: 'threat', label: 'Threat or violence' },
  { value: 'spam', label: 'Spam, selling or links' },
  { value: 'danger', label: 'Someone may be in danger' },
  { value: 'false_teaching', label: 'Not backed by Scripture' },
  { value: 'other', label: 'Something else' },
];
export const reasonLabel = (r: ReportReason | null | undefined) =>
  REPORT_REASONS.find((x) => x.value === r)?.label ?? 'Something else';

export type WallPost = {
  id: string;
  author_label: string;
  category: WallCategory;
  body: string;
  amen_count: number;
  published_at: string;
  amened_by_me: boolean;
  is_mine: boolean;
  topic_slug: string | null;
  topic_label: string | null;
};

export type Topic = { slug: string; label: string };
export type WallQuota = { posts_left: number; next_post_at: string | null; paused_until: string | null };

export const PAGE_SIZE = 20;

export async function getFeed(opts: { category?: WallCategory | null; topic?: string | null; before?: string | null }) {
  const { data, error } = await supabase.rpc('get_wall_feed', {
    p_category: opts.category ?? null,
    p_topic: opts.topic ?? null,
    p_before: opts.before ?? null,
    p_limit: PAGE_SIZE,
  });
  if (error) throw error;
  return (data ?? []) as WallPost[];
}

export async function getTopics() {
  const { data, error } = await supabase.rpc('get_wall_topics');
  if (error) throw error;
  return (data ?? []) as Topic[];
}

/**
 * Starter Scripture for a subject (or a mix of all of them). Not a member's
 * post: no author, Amens or menu. Verse text is the World English Bible.
 */
export type WallScripture = {
  id: number;
  reference: string;
  content: string;
  topic_slug: string;
  topic_label: string;
};

export async function getScriptures(topic: string | null, offset = 0) {
  const { data, error } = await supabase.rpc('get_wall_scriptures', {
    p_topic: topic,
    p_limit: PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  return (data ?? []) as WallScripture[];
}

export async function getWallQuota(): Promise<WallQuota | null> {
  const { data, error } = await supabase.rpc('my_wall_quota');
  if (error) {
    console.warn('[wall] quota', error.message);
    return null;
  }
  return ((Array.isArray(data) ? data[0] : data) as WallQuota | undefined) ?? null;
}

/** One Amen per member per post; there is no un-Amen (spec: single interaction). */
export async function sayAmen(userId: string, postId: string) {
  const { error } = await supabase.from('amens').insert({ post_id: postId, user_id: userId });
  if (error && error.code !== '23505') throw error; // already said Amen: fine
}

export async function deleteMyPost(postId: string) {
  const { error } = await supabase.rpc('delete_my_wall_post', { p_post_id: postId });
  if (error) throw error;
}

export async function reportPost(postId: string, reason: ReportReason, note: string, alsoBlock: boolean) {
  const { error } = await supabase.rpc('report_post', {
    p_post_id: postId,
    p_reason: reason,
    p_note: note.trim() || null,
    p_also_block: alsoBlock,
  });
  if (error) throw error;
}

export async function blockAuthor(postId: string) {
  const { error } = await supabase.rpc('block_author', { p_post_id: postId });
  if (error) throw error;
}

export type BlockedAuthor = { block_id: string; snippet: string | null; blocked_at: string };

export async function getBlockedAuthors() {
  const { data, error } = await supabase.rpc('my_blocked_authors');
  if (error) throw error;
  return (data ?? []) as BlockedAuthor[];
}

export async function unblock(blockId: string) {
  const { error } = await supabase.rpc('unblock', { p_block_id: blockId });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Posting (through the `wall-post` Edge Function, which runs the pre-post check)
// ---------------------------------------------------------------------------
export type NewPost = {
  category: WallCategory;
  body: string;
  topic: string | null;
  display_mode: DisplayMode;
  source_request_id?: string | null;
};
export type PostResult = { post_id: string; status: 'live' | 'pending_review'; crisis: boolean };

export class WallPostError extends Error {
  constructor(
    public code: string,
    message: string,
    public extra: { kind?: string; next_post_at?: string | null; until?: string } = {},
  ) {
    super(message);
  }
}

export async function createPost(post: NewPost): Promise<PostResult> {
  const { data, error } = await supabase.functions.invoke<PostResult>('wall-post', { body: post });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new WallPostError(payload?.error ?? 'server_error', payload?.message ?? 'Something went wrong. Please try again.', payload ?? {});
    }
    throw new WallPostError('network', "We couldn't reach Shepherd. Check your connection and try again.");
  }
  if (!data) throw new WallPostError('server_error', 'Something went wrong. Please try again.');
  return data;
}

// ---------------------------------------------------------------------------
// Notices to the author (moderation spec S7): in-app cards, no push
// ---------------------------------------------------------------------------
export type Notice = {
  id: string;
  kind: 'post_approved' | 'post_removed' | 'posting_paused' | 'banned';
  reason: ReportReason | null;
  until_at: string | null;
  created_at: string;
};

export async function getUnreadNotices() {
  const { data, error } = await supabase
    .from('member_notices')
    .select('id, kind, reason, until_at, created_at')
    .is('read_at', null)
    .neq('kind', 'banned') // shown on the closed-account screen instead
    .order('created_at', { ascending: false })
    .limit(5);
  if (error) throw error;
  return (data ?? []) as Notice[];
}

export async function markNoticeRead(id: string) {
  const { error } = await supabase.from('member_notices').update({ read_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export function noticeText(n: Notice, supportEmail: string) {
  switch (n.kind) {
    case 'post_approved':
      return 'Your post is now on The Wall.';
    case 'post_removed':
      if (n.reason === 'false_teaching') {
        return 'Our Wall asks that claims about faith be clearly supported by 2 to 3 Scripture passages. You are welcome to post it again with the verses that support it.';
      }
      return `We removed your post because it didn't fit our Community Guidelines (${reasonLabel(n.reason)}). We know mistakes happen. Thank you for helping keep The Wall a safe place.`;
    case 'posting_paused':
      return `Your posting is paused for 7 days after repeated reports. You can still read, Amen and use Refuge. Questions? ${supportEmail}`;
    case 'banned':
      return `Your account has been closed for breaking our Community Guidelines. If you think this is a mistake, write to ${supportEmail}.`;
  }
}

// ---------------------------------------------------------------------------
// Moderation (moderators only; the server checks the role)
// ---------------------------------------------------------------------------
export type QueueItem = {
  item_kind: 'post' | 'ping';
  post_id: string | null;
  ping_id: string | null;
  body: string | null;
  category: WallCategory | null;
  post_status: 'pending_review' | 'live' | 'hidden' | 'removed' | null;
  author_name: string | null;
  sources: ('member' | 'auto_filter' | 'block_signal')[];
  reasons: Partial<Record<ReportReason, number>> | null;
  notes: string[];
  report_count: number;
  first_flagged_at: string;
  overdue: boolean;
  past_removals: number | null;
  author_open_reports: number | null;
};

export async function getModerationQueue() {
  const { data, error } = await supabase.rpc('get_moderation_queue');
  if (error) throw error;
  return (data ?? []) as QueueItem[];
}

/** Route key for a queue item: "post-<id>" or "ping-<id>". */
export const itemKey = (it: QueueItem) => (it.item_kind === 'post' ? `post-${it.post_id}` : `ping-${it.ping_id}`);

/** "2 reports: Spam ×1, Not backed by Scripture ×1 · held by the pre-post check" */
export function queueSummary(it: QueueItem) {
  const parts: string[] = [];
  const reasons = Object.entries(it.reasons ?? {}) as [ReportReason, number][];
  if (it.report_count > 0) {
    parts.push(
      `${it.report_count} report${it.report_count === 1 ? '' : 's'}` +
        (reasons.length ? `: ${reasons.map(([r, n]) => `${reasonLabel(r)} ×${n}`).join(', ')}` : ''),
    );
  }
  if (it.sources.includes('auto_filter')) {
    parts.push(it.reasons?.danger ? 'held: may mention self-harm' : 'held by the pre-post check');
  }
  if (it.sources.includes('block_signal')) parts.push('author blocked by several members');
  return parts.join(' · ');
}

/** Returns the outcome: kept, notice, paused or banned. */
export async function moderateItem(item: QueueItem, action: ModerationAction, reason: ReportReason | null) {
  const { data, error } =
    item.item_kind === 'post'
      ? await supabase.rpc('moderate', { p_post_id: item.post_id, p_action: action, p_reason: reason })
      : await supabase.rpc('moderate_ping_report', { p_ping_id: item.ping_id, p_action: action, p_reason: reason });
  if (error) throw error;
  return data as string;
}

// ---------------------------------------------------------------------------
// Time labels
// ---------------------------------------------------------------------------
export function timeAgo(iso: string, now = Date.now()) {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** "in 5 hours" for the posting-limit banner. */
export function untilLabel(iso: string, now = Date.now()) {
  const mins = Math.max(1, Math.ceil((Date.parse(iso) - now) / 60_000));
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.ceil(mins / 60);
  if (hours < 48) return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  return `on ${new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}`;
}
