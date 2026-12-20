import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { makeStyles, spacing, type, useColors } from '@/constants/theme';
import {
  categoryLabel,
  getModerationQueue,
  itemKey,
  type ModerationAction,
  moderateItem,
  queueSummary,
  type QueueItem,
  REPORT_REASONS,
  type ReportReason,
  timeAgo,
} from '@/lib/wall';

const ACTIONS: { value: ModerationAction; label: string; confirm: string }[] = [
  { value: 'keep', label: 'Keep post', confirm: 'Keep it? Reports close and a held post goes live.' },
  { value: 'remove', label: 'Remove post', confirm: 'Remove it? The author gets a notice; repeat removals pause posting, then ban.' },
  { value: 'remove_and_pause', label: 'Remove and pause posting 7 days', confirm: 'Remove it and pause the author for 7 days?' },
  { value: 'ban', label: 'Ban account', confirm: 'Ban this account? All their Wall posts are removed and they are signed out.' },
];

const OUTCOME: Record<string, string> = {
  kept: 'Kept. Reports are closed.',
  notice: 'Removed. The author sees a gentle notice.',
  paused: 'Removed. The author can’t post for 7 days.',
  banned: 'Account closed and signed out.',
};

// Moderation spec S8 item detail + Flow F. Author history is counts only;
// the name shows only if the author opted in to showing it.
export default function ModerationItemScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const [item, setItem] = useState<QueueItem | null | undefined>(undefined);
  const [action, setAction] = useState<ModerationAction | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getModerationQueue()
      .then((q) => setItem(q.find((it) => itemKey(it) === itemId) ?? null))
      .catch(() => setItem(null));
  }, [itemId]);

  // Pre-select the reason most members gave.
  const topReason = useMemo(() => {
    const entries = Object.entries(item?.reasons ?? {}) as [ReportReason, number][];
    return entries.sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }, [item]);

  const choose = (a: ModerationAction) => {
    setAction(a);
    setReason(a === 'keep' ? null : (reason ?? topReason));
    setError(null);
  };

  const submit = () => {
    if (!item || !action) return;
    const a = ACTIONS.find((x) => x.value === action)!;
    Alert.alert(a.label, a.confirm, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Confirm',
        style: action === 'keep' ? 'default' : 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            const outcome = await moderateItem(item, action, reason);
            Alert.alert('Done', OUTCOME[outcome] ?? 'Saved.', [{ text: 'OK', onPress: () => router.back() }]);
          } catch {
            setError("That didn't save. Please try again.");
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const header = (
    <View style={styles.header}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12}>
        <Ionicons name="chevron-back" size={28} color={colors.text} />
      </Pressable>
      <Heading>Review</Heading>
    </View>
  );

  if (item === undefined) {
    return (
      <Screen>
        {header}
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xl }} />
      </Screen>
    );
  }
  if (item === null) {
    return (
      <Screen>
        {header}
        <Body muted>This item is no longer in the queue.</Body>
      </Screen>
    );
  }

  const isPost = item.item_kind === 'post';
  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            label={action ? ACTIONS.find((a) => a.value === action)!.label : 'Choose an action'}
            onPress={submit}
            disabled={!action || (action !== 'keep' && !reason)}
            loading={busy}
          />
        </>
      }>
      {header}
      <Small muted>
        {isPost ? categoryLabel(item.category!).toUpperCase() : 'PRAYER REQUEST SUMMARY'} · flagged {timeAgo(item.first_flagged_at)}
        {item.overdue ? ' · over 12 hours' : ''}
      </Small>
      <Card>
        <Text style={styles.body} selectable>
          {item.body}
        </Text>
        <Small muted>{item.author_name ? `Posted by ${item.author_name}` : 'Author is anonymous'}</Small>
      </Card>

      <Card>
        <Small style={{ color: colors.accent }}>{queueSummary(item)}</Small>
        {item.notes.map((n, i) => (
          <Small key={i} muted>
            “{n}”
          </Small>
        ))}
        <Small muted>
          Author history: {item.past_removals ?? 0} removal{item.past_removals === 1 ? '' : 's'} in 12 months,{' '}
          {item.author_open_reports ?? 0} open report{item.author_open_reports === 1 ? '' : 's'}
        </Small>
      </Card>

      {item.reasons?.false_teaching ? (
        <Card style={{ borderWidth: 1, borderColor: colors.border }}>
          <Small>
            Not backed by Scripture: keep it if 2 to 3 WEB passages clearly support the claim. A personal testimony is a
            story, not a teaching claim. Removal for this reason is never a strike.
          </Small>
        </Card>
      ) : null}

      <Heading style={{ fontSize: 17 }}>Action</Heading>
      {ACTIONS.filter((a) => isPost || a.value !== 'remove_and_pause').map((a) => (
        <Radio key={a.value} label={isPost ? a.label : a.label.replace('post', 'request')} on={action === a.value} onPress={() => choose(a.value)} />
      ))}

      {action && action !== 'keep' ? (
        <>
          <Heading style={{ fontSize: 17 }}>Reason</Heading>
          <Small muted>The author sees this reason. Threat or sexual content closes the account at once.</Small>
          {REPORT_REASONS.map((r) => (
            <Radio key={r.value} label={r.label} on={reason === r.value} onPress={() => setReason(r.value)} />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function Radio({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={onPress} style={styles.radioRow}>
      <View style={[styles.radio, on && { borderColor: colors.accent }]}>{on ? <View style={styles.dot} /> : null}</View>
      <Text style={styles.radioText}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  body: { fontSize: 17, lineHeight: 28, color: colors.text },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  radioText: { ...type.body, color: colors.text, flex: 1 },
}));
