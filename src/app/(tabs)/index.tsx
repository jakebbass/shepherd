import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, Text, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ChipRow } from '@/components/wall/chips';
import { PostCard } from '@/components/wall/post-card';
import { ScriptureCard } from '@/components/wall/scripture-card';
import { BlockConfirm, PostMenu, ReportSheet } from '@/components/wall/safety-sheets';
import { Toast, useToast } from '@/components/wall/toast';
import { Body, Button, Card, Small } from '@/components/ui';
import { makeStyles, radius, spacing, type, useColors } from '@/constants/theme';
import { links } from '@/lib/legal';
import {
  blockAuthor,
  CATEGORIES,
  deleteMyPost,
  getFeed,
  getScriptures,
  getTopics,
  getUnreadNotices,
  getWallQuota,
  markNoticeRead,
  type Notice,
  noticeText,
  PAGE_SIZE,
  reportPost,
  sayAmen,
  type Topic,
  untilLabel,
  type WallCategory,
  type WallPost,
  type WallQuota,
  type WallScripture,
} from '@/lib/wall';
import { useMembership } from '@/providers/membership';
import { useSession } from '@/providers/session';

type CategoryFilter = WallCategory | 'all';
const ALL_TOPICS = '__all';
type VersePage = { verses: WallScripture[]; more: boolean };
const NO_VERSES: VersePage = { verses: [], more: false };
type Row = { kind: 'post'; post: WallPost } | { kind: 'verse'; verse: WallScripture };

// V1 spec Screen 1: calm, text-first feed. Category pills, an optional topic
// filter (Jake, 2026-12-18), Amen only, 2 posts per rolling 24 hours. On All and
// Scripture, starter verses for the subject follow the members' posts, so the
// Wall has something to read before anyone has shared (Jake, 2026-12-23).
export default function WallScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { session } = useSession();
  const { requireAccess } = useMembership();
  const userId = session?.user.id;
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [topic, setTopic] = useState<string>(ALL_TOPICS);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [posts, setPosts] = useState<WallPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [verses, setVerses] = useState<WallScripture[]>([]);
  const [hasMoreVerses, setHasMoreVerses] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<WallQuota | null>(null);
  const [showLimit, setShowLimit] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [menuPost, setMenuPost] = useState<WallPost | null>(null);
  const [reportTarget, setReportTarget] = useState<WallPost | null>(null);
  const [blockTarget, setBlockTarget] = useState<WallPost | null>(null);
  const toast = useToast();
  const request = useRef(0);

  const filters = useMemo(
    () => ({ category: category === 'all' ? null : category, topic: topic === ALL_TOPICS ? null : topic }),
    [category, topic],
  );
  const showsVerses = category === 'all' || category === 'scripture';

  // Verses come after the last post. If a page fails to load, the posts still
  // show and `more` stays true, so the next scroll tries that page again.
  const versePage = useCallback(
    async (offset: number): Promise<VersePage> => {
      try {
        const verses = await getScriptures(filters.topic, offset);
        return { verses, more: verses.length === PAGE_SIZE };
      } catch {
        return { verses: [], more: true };
      }
    },
    [filters],
  );

  const load = useCallback(async () => {
    const id = ++request.current;
    setError(null);
    try {
      const page = await getFeed(filters);
      const morePosts = page.length === PAGE_SIZE;
      const firstVerses = showsVerses && !morePosts ? await versePage(0) : NO_VERSES;
      if (id !== request.current) return; // a newer filter won
      setPosts(page);
      setHasMore(morePosts);
      setVerses(firstVerses.verses);
      setHasMoreVerses(firstVerses.more);
    } catch {
      if (id === request.current) setError("We couldn't load The Wall. Pull down to try again.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [filters, showsVerses, versePage]);

  const loadSideData = useCallback(() => {
    getWallQuota().then(setQuota);
    getUnreadNotices().then(setNotices).catch(() => {});
  }, []);

  // New filter: show the loader instead of the old filter's posts. The focus
  // effect below does the loading (it re-runs when `load` changes).
  const changeFilter = <T,>(current: T, set: (v: T) => void) => (v: T) => {
    if (v === current) return;
    setLoading(true);
    setPosts([]);
    setVerses([]);
    set(v);
  };

  useEffect(() => {
    getTopics().then(setTopics).catch(() => {});
  }, []);

  // Back from the composer or another tab: fresh posts, quota and notices.
  useFocusEffect(
    useCallback(() => {
      load();
      loadSideData();
    }, [load, loadSideData]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    loadSideData();
    setRefreshing(false);
  };

  const loadMore = async () => {
    if (loadingMore || loading || (!hasMore && !hasMoreVerses)) return;
    setLoadingMore(true);
    const id = request.current;
    try {
      if (!hasMore) {
        const next = await versePage(verses.length);
        if (id !== request.current) return;
        setVerses((prev) => [...prev, ...next.verses]);
        setHasMoreVerses(next.more);
        return;
      }
      const page = await getFeed({ ...filters, before: posts[posts.length - 1].published_at });
      const morePosts = page.length === PAGE_SIZE;
      const firstVerses = showsVerses && !morePosts ? await versePage(0) : NO_VERSES;
      if (id !== request.current) return;
      setPosts((prev) => [...prev, ...page.filter((p) => !prev.some((q) => q.id === p.id))]);
      setHasMore(morePosts);
      setVerses(firstVerses.verses);
      setHasMoreVerses(firstVerses.more);
    } catch {
      // Leave what is shown; the next scroll tries again.
    } finally {
      setLoadingMore(false);
    }
  };

  const amen = useCallback(
    async (post: WallPost) => {
      if (!userId || post.amened_by_me) return;
      const bump = (by: number, mine: boolean) =>
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? { ...p, amened_by_me: mine, amen_count: p.amen_count + by } : p)),
        );
      bump(1, true);
      try {
        await sayAmen(userId, post.id);
      } catch {
        bump(-1, false);
        toast.show("We couldn't send your Amen. Please try again.");
      }
    },
    [userId, toast],
  );

  // A second sheet can't open while the first is still sliding away (iOS).
  const after = (fn: () => void) => setTimeout(fn, 350);
  const remove = (postId: string) => setPosts((prev) => prev.filter((p) => p.id !== postId));

  const startPost = () => {
    if (!requireAccess()) return;
    if (quota && (quota.posts_left <= 0 || quota.paused_until)) {
      setShowLimit(true);
      return;
    }
    router.push('/wall/new');
  };

  const dismissNotice = (n: Notice) => {
    setNotices((prev) => prev.filter((x) => x.id !== n.id));
    markNoticeRead(n.id).catch(() => {});
  };

  const rows = useMemo<Row[]>(
    () => [
      ...posts.map((post) => ({ kind: 'post' as const, post })),
      ...verses.map((verse) => ({ kind: 'verse' as const, verse })),
    ],
    [posts, verses],
  );

  const header = (
    <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>
          Shepherd
        </Text>
        <Small muted>THE WALL</Small>
      </View>
      <ChipRow
        label="Category"
        options={[{ value: 'all' as CategoryFilter, label: 'All' }, ...CATEGORIES]}
        value={category}
        onChange={changeFilter(category, setCategory)}
      />
      {topics.length ? (
        <ChipRow
          label="Topic"
          options={[{ value: ALL_TOPICS, label: 'All topics' }, ...topics.map((t) => ({ value: t.slug, label: t.label }))]}
          value={topic}
          onChange={changeFilter(topic, setTopic)}
        />
      ) : null}

      {notices.map((n) => (
        <Card key={n.id} style={styles.notice}>
          <Body>{noticeText(n, links.supportEmail)}</Body>
          <Pressable onPress={() => dismissNotice(n)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'flex-end' }}>
            <Small style={{ color: colors.accent, fontWeight: '600' }}>OK</Small>
          </Pressable>
        </Card>
      ))}

      {showLimit && quota ? <LimitBanner quota={quota} onClose={() => setShowLimit(false)} /> : null}
      {error ? <Body muted>{error}</Body> : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Animated.FlatList
        data={rows}
        keyExtractor={(row) => (row.kind === 'post' ? row.post.id : `verse-${row.verse.id}`)}
        renderItem={({ item }) =>
          item.kind === 'post' ? (
            <PostCard post={item.post} onAmen={amen} onMenu={setMenuPost} />
          ) : (
            <ScriptureCard verse={item.verse} />
          )
        }
        itemLayoutAnimation={LinearTransition}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={header}
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xxl }} />
          ) : error ? undefined : (
            <Card>
              <Body>
                {filters.category || filters.topic
                  ? 'Nothing here yet. Try another filter, or be the first to share.'
                  : 'The Wall is quiet. Share what God has done, a Scripture, or an answered prayer.'}
              </Body>
              {!showsVerses ? (
                <Button
                  label="Read Scripture instead"
                  variant="secondary"
                  onPress={() => changeFilter<CategoryFilter>(category, setCategory)('scripture')}
                  style={{ marginTop: spacing.md }}
                />
              ) : null}
            </Card>
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accent} style={{ margin: spacing.lg }} /> : undefined}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
        contentContainerStyle={styles.list}
      />

      <Pressable
        onPress={startPost}
        accessibilityRole="button"
        accessibilityLabel="Share to Wall"
        style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}>
        <Ionicons name="create-outline" size={20} color={colors.accentText} />
        <Text style={styles.fabText}>Share to Wall</Text>
      </Pressable>

      <PostMenu
        post={menuPost}
        onClose={() => setMenuPost(null)}
        onReport={() => {
          const p = menuPost;
          setMenuPost(null);
          after(() => setReportTarget(p));
        }}
        onBlock={() => {
          const p = menuPost;
          setMenuPost(null);
          after(() => setBlockTarget(p));
        }}
        onDelete={async () => {
          const p = menuPost;
          setMenuPost(null);
          if (!p) return;
          try {
            await deleteMyPost(p.id);
            remove(p.id);
            toast.show('Your post was deleted.');
          } catch {
            toast.show("We couldn't delete your post. Please try again.");
          }
        }}
      />
      <ReportSheet
        key={`report-${reportTarget?.id}`}
        post={reportTarget}
        onClose={() => setReportTarget(null)}
        onSend={async (reason, note, alsoBlock) => {
          const p = reportTarget!;
          await reportPost(p.id, reason, note, alsoBlock);
          setReportTarget(null);
          remove(p.id);
          if (alsoBlock) load(); // the author's other posts leave too
          toast.show("Thank you. You won't see this post again, and a moderator will review it within 24 hours.");
        }}
      />
      <BlockConfirm
        key={`block-${blockTarget?.id}`}
        post={blockTarget}
        onClose={() => setBlockTarget(null)}
        onBlock={async () => {
          const p = blockTarget!;
          await blockAuthor(p.id);
          setBlockTarget(null);
          remove(p.id);
          load(); // every post by that author leaves the feed
          toast.show('Author blocked. You can undo this in Settings > Blocked authors.');
        }}
      />
      <Toast message={toast.message} />
    </SafeAreaView>
  );
}

function LimitBanner({ quota, onClose }: { quota: WallQuota; onClose: () => void }) {
  const styles = useStyles();
  const text = quota.paused_until
    ? `Your posting is paused until ${new Date(quota.paused_until).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}. You can still read, Amen and use Refuge.`
    : `To keep The Wall calm and intentional, members can post up to 2 times daily.${
        quota.next_post_at ? ` You can post again ${untilLabel(quota.next_post_at)}.` : ''
      }`;
  return (
    <Card style={styles.notice}>
      <Body accessibilityLiveRegion="polite">{text}</Body>
      <Button label="OK" variant="ghost" onPress={onClose} style={{ alignSelf: 'flex-end', minHeight: 36 }} />
    </Card>
  );
}

const Separator = () => <View style={{ height: spacing.md }} />;

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.lg, paddingBottom: 120 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  title: { ...type.title, color: colors.text },
  notice: { borderWidth: 1, borderColor: colors.accent },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    minHeight: 52,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  fabText: { fontSize: 16, fontWeight: '600', color: colors.accentText },
}));
