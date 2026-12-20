import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import { Body, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import { type BlockedAuthor, getBlockedAuthors, unblock } from '@/lib/wall';

// Moderation spec S5: Settings > Blocked authors. There are no names to show,
// so each row quotes the post you blocked them from.
export default function BlockedAuthorsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const [rows, setRows] = useState<BlockedAuthor[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getBlockedAuthors()
      .then(setRows)
      .catch(() => setError("We couldn't load your blocked authors. Please try again."));
  }, []);
  useEffect(load, [load]);

  const confirmUnblock = (row: BlockedAuthor) =>
    Alert.alert('Unblock this author?', 'Their posts will show on The Wall again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unblock',
        onPress: async () => {
          try {
            await unblock(row.block_id);
            setRows((prev) => prev?.filter((r) => r.block_id !== row.block_id) ?? null);
          } catch {
            setError("We couldn't unblock this author. Please try again.");
          }
        },
      },
    ]);

  return (
    <Screen>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12}>
          <Ionicons name="chevron-back" size={28} color={colors.text} />
        </Pressable>
        <Heading>Blocked authors</Heading>
      </View>
      <ErrorText>{error}</ErrorText>
      {rows === null ? (
        error ? null : <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
      ) : rows.length === 0 ? (
        <Body muted>You haven&apos;t blocked anyone.</Body>
      ) : (
        rows.map((r) => (
          <Card key={r.block_id}>
            <Body>{r.snippet ? `Author of: “${r.snippet}${r.snippet.length >= 60 ? '…' : ''}”` : 'A post you blocked from'}</Body>
            <View style={styles.row}>
              <Small muted>Blocked {new Date(r.blocked_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</Small>
              <Pressable onPress={() => confirmUnblock(r)} accessibilityRole="button" hitSlop={8}>
                <Small style={{ color: colors.accent, fontWeight: '600' }}>Unblock</Small>
              </Pressable>
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
}));
