import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Small } from '@/components/ui';
import { makeStyles, radius } from '@/constants/theme';

/** Current time, ticking every `ms` while mounted. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function formatRemaining(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The 3-minute bar on a ping. Empties as the window closes. */
export function CountdownBar({ startedAt, endsAt }: { startedAt: string; endsAt: string }) {
  const styles = useStyles();
  const now = useNow();
  const start = Date.parse(startedAt);
  const end = Date.parse(endsAt);
  const left = Math.max(0, end - now);
  const fraction = end > start ? Math.min(1, left / (end - start)) : 0;
  return (
    <View style={{ gap: 6 }}>
      <View
        style={styles.track}
        accessibilityRole="progressbar"
        accessibilityLabel="Time left to respond"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100), text: formatRemaining(left) }}>
        <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
      </View>
      <Small muted>{left > 0 ? `${formatRemaining(left)} left to respond` : 'Time is up'}</Small>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.accent, borderRadius: radius.pill },
}));
