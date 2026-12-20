import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { Button, Checkbox, CrisisBanner, ErrorText, Small } from '@/components/ui';
import { makeStyles, radius, spacing, type, useColors } from '@/constants/theme';
import { REPORT_REASONS, type ReportReason, type WallPost } from '@/lib/wall';

import { Sheet, SheetRow } from './sheet';

// Moderation spec S1 (post menu), S2 (report sheet), S4 (block confirm).
// Render ReportSheet and BlockConfirm with key={post id} so each post gets a fresh form.

export function PostMenu({
  post,
  onClose,
  onReport,
  onBlock,
  onDelete,
}: {
  post: WallPost | null;
  onClose: () => void;
  onReport: () => void;
  onBlock: () => void;
  onDelete: () => void;
}) {
  return (
    <Sheet visible={!!post} onClose={onClose}>
      {post?.is_mine ? (
        <SheetRow label="Delete my post" onPress={onDelete} />
      ) : (
        <>
          <SheetRow label="Report post" onPress={onReport} />
          <SheetRow label="Block this author" onPress={onBlock} />
        </>
      )}
      <SheetRow label="Cancel" muted onPress={onClose} />
    </Sheet>
  );
}

export function ReportSheet({
  post,
  onClose,
  onSend,
}: {
  post: WallPost | null;
  onClose: () => void;
  onSend: (reason: ReportReason, note: string, alsoBlock: boolean) => Promise<void>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSend(reason, note, alsoBlock);
    } catch {
      setError("We couldn't send your report. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={!!post}
      onClose={onClose}
      title="Report this post"
      subtitle="Reports are private. The author is never told who reported it.">
      <View accessibilityRole="radiogroup" style={{ gap: 2 }}>
        {REPORT_REASONS.map((r) => {
          const on = r.value === reason;
          return (
            <Pressable
              key={r.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setReason(r.value)}
              style={styles.reason}>
              <View style={[styles.radio, on && styles.radioOn]}>{on ? <View style={styles.dot} /> : null}</View>
              <Text style={styles.reasonText}>{r.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <TextInput
        value={note}
        onChangeText={setNote}
        maxLength={200}
        multiline
        placeholder="Anything our moderators should know?"
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        accessibilityLabel="Optional note for moderators"
        style={styles.note}
      />
      <Checkbox checked={alsoBlock} onChange={setAlsoBlock}>
        <Text style={styles.reasonText}>Also block this author</Text>
      </Checkbox>
      {reason === 'danger' ? <CrisisBanner /> : null}
      <ErrorText>{error}</ErrorText>
      <Button label="Send report" onPress={send} disabled={!reason} loading={busy} />
      <Button label="Cancel" variant="ghost" onPress={onClose} />
    </Sheet>
  );
}

export function BlockConfirm({
  post,
  onClose,
  onBlock,
}: {
  post: WallPost | null;
  onClose: () => void;
  onBlock: () => Promise<void>;
}) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const block = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await onBlock();
    } catch {
      setError("We couldn't block this author. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={!!post} onClose={onClose} title="Block this author?">
      <Small muted>
        You won&apos;t see any of their posts on The Wall. They won&apos;t be told, and they still won&apos;t know who you
        are.
      </Small>
      <ErrorText>{error}</ErrorText>
      {/* Muted gold outline: red is too loud for this palette (spec S4). */}
      <Button label="Block" variant="secondary" style={styles.block} onPress={block} loading={busy} />
      <Button label="Cancel" variant="ghost" onPress={onClose} />
    </Sheet>
  );
}

const useStyles = makeStyles((colors) => ({
  reason: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  reasonText: { ...type.body, color: colors.text },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: colors.accent },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  note: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 72,
    textAlignVertical: 'top',
  },
  block: { borderColor: colors.accent },
}));
