import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Switch, View } from 'react-native';

import { CountdownBar, useNow } from '@/components/pings/countdown';
import { Body, Card, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { makeStyles, radius, spacing, useColors } from '@/constants/theme';
import { isAnswerable, setAvailableToPray, useMyPings, type MyPing } from '@/lib/pings';
import { registerPushToken } from '@/lib/push';
import { openMembership, useMembership } from '@/providers/membership';
import { useSession } from '@/providers/session';

export default function PrayerRoomScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { session, profile, refresh } = useSession();
  const userId = session?.user.id;
  const { pings, loading, reload } = useMyPings(userId);
  const now = useNow();
  const { canIntercede } = useMembership();

  // Optimistic toggle: `pending` shows the new value until the saved profile catches up.
  const [pending, setPending] = useState<boolean | null>(null);
  const available = pending ?? profile?.is_available_to_pray ?? false;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [pushOff, setPushOff] = useState(false);

  useFocusEffect(
    useCallback(() => {
      reload();
      Notifications.getPermissionsAsync()
        .then((p) => setPushOff(!p.granted))
        .catch(() => {});
    }, [reload]),
  );

  async function toggle(next: boolean) {
    if (!userId) return;
    // Praying for others is free (Jake, 2026-12-18); this only applies if
    // app_settings.intercession_requires_membership is ever turned on.
    if (next && !canIntercede) return openMembership();
    setPending(next);
    setSaving(true);
    setError(undefined);
    try {
      if (next) {
        // Pings mostly arrive while the app is closed, so make sure this phone can get them.
        const token = await registerPushToken(userId).catch(() => null);
        setPushOff(!token);
      }
      await setAvailableToPray(userId, next);
      await refresh();
    } catch {
      setError('Could not change your availability. Please try again.');
    } finally {
      setPending(null);
      setSaving(false);
    }
  }

  const open = pings.filter((p) => isAnswerable(p, now));
  const committed = pings.filter((p) => p.status === 'accepted');

  return (
    <Screen edges={['top']}>
      <Small muted>PRAYER ROOM</Small>
      <Title>Stand in the gap</Title>

      <Card>
        <View style={styles.row}>
          <View style={[styles.dot, { backgroundColor: available ? '#22C55E' : colors.border }]} />
          <View style={{ flex: 1 }}>
            <Heading style={{ fontSize: 17 }}>Available to Pray</Heading>
            <Small muted>
              {available ? 'You are in the intercessor pool to receive prayer pings.' : 'You will not receive prayer pings.'}
            </Small>
          </View>
          <Switch
            accessibilityLabel="Available to Pray"
            value={available}
            disabled={saving}
            onValueChange={toggle}
            trackColor={{ true: colors.accent, false: colors.border }}
          />
        </View>
        {available && pushOff ? (
          <Pressable onPress={() => Linking.openSettings()} accessibilityRole="link">
            <Small style={{ color: colors.accent }}>
              Notifications are off for Shepherd, so pings will only reach you while the app is open. Tap to turn them
              on in Settings.
            </Small>
          </Pressable>
        ) : null}
        <ErrorText>{error}</ErrorText>
        <Small muted>
          Requests come from “a brother or sister in Christ.” You never see who asked, and they never see who prayed.
        </Small>
      </Card>

      {loading ? <ActivityIndicator color={colors.accent} /> : null}

      {open.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <Small muted>NEEDS PRAYER NOW</Small>
          {open.map((p) => (
            <PingRow key={p.ping_id} ping={p} />
          ))}
        </View>
      ) : null}

      {committed.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <Small muted>YOU SAID YOU WOULD PRAY</Small>
          {committed.map((p) => (
            <PingRow key={p.ping_id} ping={p} />
          ))}
        </View>
      ) : null}

      {!loading && open.length === 0 && committed.length === 0 ? (
        <Card>
          <Body muted>
            {available
              ? 'No requests right now. When a brother or sister needs prayer, you will be notified here.'
              : 'Turn on Available to Pray when you are ready to stand with someone in prayer.'}
          </Body>
        </Card>
      ) : null}
    </Screen>
  );
}

function PingRow({ ping }: { ping: MyPing }) {
  const colors = useColors();
  const styles = useStyles();
  const accepted = ping.status === 'accepted';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accepted ? 'Open the prayer you committed to' : 'Open prayer request'}
      onPress={() => router.push(`/intercede/${ping.ping_id}`)}
      style={({ pressed }) => [styles.ping, pressed && { opacity: 0.85 }]}>
      <View style={[styles.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1, gap: spacing.xs }}>
          {ping.struggle ? <Small style={{ color: colors.accent }}>{ping.struggle.toUpperCase()}</Small> : null}
          <Body numberOfLines={3}>{ping.share_summary ?? 'A brother or sister in Christ needs prayer.'}</Body>
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
      </View>
      {accepted ? (
        <Small muted>Tap when you have prayed.</Small>
      ) : (
        <CountdownBar startedAt={ping.pinged_at} endsAt={ping.expires_at} />
      )}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dot: { width: 10, height: 10, borderRadius: 5 },
  ping: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: spacing.lg,
    gap: spacing.md,
  },
}));
