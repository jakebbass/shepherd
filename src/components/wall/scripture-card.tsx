import { memo } from 'react';
import { Text, View } from 'react-native';

import { makeStyles, radius, spacing, type } from '@/constants/theme';
import type { WallScripture } from '@/lib/wall';

// Starter Scripture on the Wall. Looks different from a member's post on
// purpose (no author, time, Amen or menu), so nobody takes it for one.
export const ScriptureCard = memo(function ScriptureCard({ verse }: { verse: WallScripture }) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Text style={styles.reference}>{verse.reference}</Text>
      <Text style={styles.body} selectable>
        {verse.content}
      </Text>
      <Text style={styles.topic}>{verse.topic_label}</Text>
    </View>
  );
});

const useStyles = makeStyles((colors) => ({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderLeftWidth: 4,
    borderLeftColor: colors.accent,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  reference: { fontSize: 17, fontWeight: '600', color: colors.accent },
  body: { fontSize: 17, lineHeight: 28, color: colors.text },
  topic: { ...type.small, color: colors.textMuted },
}));
