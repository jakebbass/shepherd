import { useCallback, useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';

import { makeStyles, radius, spacing, type } from '@/constants/theme';

/** Quiet confirmation at the bottom of the screen (moderation spec S3, S4). */
export function useToast(ms = 4500) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(
    (m: string) => {
      if (timer.current) clearTimeout(timer.current);
      setMessage(m);
      timer.current = setTimeout(() => setMessage(null), ms);
    },
    [ms],
  );
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return { message, show };
}

export function Toast({ message }: { message: string | null }) {
  const styles = useStyles();
  if (!message) return null;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutDown} style={styles.toast} accessibilityLiveRegion="polite">
      <Text style={styles.text} accessibilityRole="alert">
        {message}
      </Text>
    </Animated.View>
  );
}

const useStyles = makeStyles((colors) => ({
  toast: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: 88, // above the Share to Wall button
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  text: { ...type.small, color: colors.text },
}));
