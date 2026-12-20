import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';

import { makeStyles, radius, spacing, type, useColors } from '@/constants/theme';
import { categoryLabel, timeAgo, type WallPost } from '@/lib/wall';

// V1 spec Post Card: author tag, category pill, relative time, plain body,
// one Amen button. No comments, shares, likes or profile links.
export const PostCard = memo(function PostCard({
  post,
  onAmen,
  onMenu,
}: {
  post: WallPost;
  onAmen: (post: WallPost) => void;
  onMenu: (post: WallPost) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const amens = post.amen_count === 1 ? '1 Amen' : `${post.amen_count} Amens`;
  return (
    <Animated.View exiting={FadeOut.duration(350)} style={styles.card}>
      <View style={styles.top}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.author}>{post.author_label}</Text>
          <View style={styles.tags}>
            <Text style={styles.tag}>{categoryLabel(post.category).toUpperCase()}</Text>
            {post.topic_label ? <Text style={[styles.tag, styles.topic]}>{post.topic_label}</Text> : null}
          </View>
        </View>
        <Text style={styles.time}>{timeAgo(post.published_at)}</Text>
        <Pressable
          onPress={() => onMenu(post)}
          accessibilityRole="button"
          accessibilityLabel={post.is_mine ? 'Options for your post' : 'Report or block'}
          style={styles.menu}>
          <Ionicons name="ellipsis-horizontal" size={18} color={colors.textMuted} />
        </Pressable>
      </View>

      <Text style={styles.body} selectable>
        {post.body}
      </Text>

      <Pressable
        onPress={() => onAmen(post)}
        disabled={post.amened_by_me || post.is_mine}
        accessibilityRole="button"
        accessibilityState={{ selected: post.amened_by_me, disabled: post.amened_by_me || post.is_mine }}
        accessibilityLabel={post.amened_by_me ? `Amened. ${amens}` : `Amen. ${amens}`}
        style={({ pressed }) => [styles.amen, post.amened_by_me && styles.amenOn, pressed && { opacity: 0.8 }]}>
        <Ionicons
          name={post.amened_by_me ? 'heart' : 'heart-outline'}
          size={18}
          color={post.amened_by_me ? colors.accentText : colors.accent}
        />
        <Text style={[styles.amenText, post.amened_by_me && { color: colors.accentText }]}>
          {post.amened_by_me ? 'Amened' : 'Amen'} · {amens}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

const useStyles = makeStyles((colors) => ({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  author: { ...type.small, color: colors.text, fontWeight: '600' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  tag: {
    ...type.label,
    color: colors.textMuted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  topic: { letterSpacing: 0, textTransform: 'none', color: colors.accent, borderColor: colors.accent },
  time: { ...type.small, color: colors.textMuted },
  // 44pt tap target (moderation spec S1)
  menu: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -12, marginRight: -12 },
  body: { fontSize: 17, lineHeight: 28, color: colors.text },
  amen: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  amenOn: { backgroundColor: colors.accent },
  amenText: { fontSize: 14, fontWeight: '600', color: colors.accent },
}));
