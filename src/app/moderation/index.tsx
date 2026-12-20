import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Body, Card, ErrorText, Heading, Small } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import { categoryLabel, getModerationQueue, itemKey, queueSummary, type QueueItem, timeAgo } from '@/lib/wall';

// Moderation spec S8: open items, oldest first, red dot past 12 hours.
// The server refuses anyone without the moderator role.
export default function ModerationQueueScreen() {
  const colors = useColors();
  const styles = useStyles();
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await getModerationQueue());
      setError(null);
    } catch {
      setError("We couldn't load the queue. Pull down to try again.");
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12}>
            <Ionicons name="chevron-back" size={28} color={colors.text} />
          </Pressable>
          <Heading>Moderation</Heading>
        </View>
        <Small muted>Act on every item within 24 hours. Hidden posts stay hidden until you decide.</Small>
        <ErrorText>{error}</ErrorText>
        {items === null ? (
          error ? null : <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
        ) : items.length === 0 ? (
          <Card>
            <Body>Nothing to review. Thank you for keeping The Wall a safe place.</Body>
          </Card>
        ) : (
          items.map((it) => (
            <Pressable
              key={itemKey(it)}
              accessibilityRole="button"
              onPress={() => router.push(`/moderation/${itemKey(it)}` as Href)}>
              <Card>
                <View style={styles.row}>
                  {it.overdue ? <View style={styles.dot} accessibilityLabel="Waiting more than 12 hours" /> : null}
                  <Small muted style={{ flex: 1 }}>
                    {it.item_kind === 'ping' ? 'PRAYER REQUEST' : categoryLabel(it.category!).toUpperCase()}
                    {it.post_status === 'pending_review' ? ' · WAITING FOR REVIEW' : it.post_status === 'hidden' ? ' · HIDDEN' : ''}
                  </Small>
                  <Small muted>{timeAgo(it.first_flagged_at)}</Small>
                </View>
                <Text style={styles.body} numberOfLines={4}>
                  {it.body}
                </Text>
                <Small style={{ color: colors.accent }}>{queueSummary(it)}</Small>
              </Card>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((colors) => ({
  scroll: { padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger },
  body: { fontSize: 16, lineHeight: 24, color: colors.text },
}));
