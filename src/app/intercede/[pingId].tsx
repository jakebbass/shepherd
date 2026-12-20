import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { CountdownBar, useNow } from '@/components/pings/countdown';
import { Body, Button, Card, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import {
  acceptPing,
  getMyPings,
  isAnswerable,
  markPrayed,
  passPing,
  REPORT_REASONS,
  reportPing,
  type MyPing,
  type ReportReason,
} from '@/lib/pings';
import { supabase } from '@/lib/supabase';

// Screen 5 of the V1 spec: the intercessor's view of one ping.
export default function IntercedeScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { pingId } = useLocalSearchParams<{ pingId: string }>();
  const [ping, setPing] = useState<MyPing | null>();
  const [busy, setBusy] = useState<'accept' | 'pass' | 'prayed' | 'report'>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [reporting, setReporting] = useState(false);
  const now = useNow();

  const load = useCallback(async () => {
    try {
      const all = await getMyPings(true);
      setPing(all.find((p) => p.ping_id === pingId) ?? null);
    } catch {
      setError('Could not load this request. Check your connection.');
    }
  }, [pingId]);

  useEffect(() => {
    let live = true;
    getMyPings(true)
      .then((all) => live && setPing(all.find((p) => p.ping_id === pingId) ?? null))
      .catch(() => live && setError('Could not load this request. Check your connection.'));
    // Our own ping row changes when the request closes for everyone.
    const channel = supabase
      .channel(`ping:${pingId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pings', filter: `id=eq.${pingId}` }, () =>
        load(),
      )
      .subscribe();
    return () => {
      live = false;
      supabase.removeChannel(channel);
    };
  }, [pingId, load]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/prayer-room'));

  async function run(kind: NonNullable<typeof busy>, fn: () => Promise<void>) {
    setBusy(kind);
    setError(undefined);
    try {
      await fn();
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setBusy(undefined);
    }
  }

  if (ping === undefined) {
    return (
      <Screen>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }

  if (ping === null) {
    return (
      <Screen footer={<Button label="Back to Prayer Room" variant="secondary" onPress={close} />}>
        <Title>Request not found</Title>
        <Body muted>This prayer request is no longer available.</Body>
        <ErrorText>{error}</ErrorText>
      </Screen>
    );
  }

  const answerable = isAnswerable(ping, now);
  const header = (
    <>
      <Small muted>PRAYER REQUEST RECEIVED</Small>
      <Title>A brother or sister in Christ needs prayer</Title>
    </>
  );
  const burden = (
    <Card>
      {ping.struggle ? <Small style={{ color: colors.accent }}>{ping.struggle.toUpperCase()}</Small> : null}
      <Body>{ping.share_summary}</Body>
    </Card>
  );

  // Committed: guided prayer sheet.
  if (ping.status === 'accepted' || ping.status === 'prayed') {
    const prayed = ping.status === 'prayed';
    return (
      <Screen
        footer={
          prayed ? (
            <Button label="Done" variant="secondary" onPress={close} />
          ) : (
            <Button
              label="I Have Prayed"
              loading={busy === 'prayed'}
              onPress={() =>
                run('prayed', async () => {
                  await markPrayed(ping.ping_id);
                  await load();
                })
              }
            />
          )
        }>
        <Small muted>{prayed ? 'THANK YOU' : 'YOU SAID YOU WOULD PRAY'}</Small>
        <Title>{prayed ? 'Your prayer was shared' : 'Pray with Scripture'}</Title>
        {burden}
        {(ping.scriptures ?? []).map((s) => (
          <Card key={s.reference}>
            <Body style={styles.scripture}>{s.content}</Body>
            <Small muted>{s.reference} (WEB)</Small>
          </Card>
        ))}
        {!prayed ? (
          <Card>
            <Heading style={{ fontSize: 17 }}>A way to begin</Heading>
            <Body muted>
              Father, in Jesus’ name I lift up my brother or sister to You. Holy Spirit, come close to them right now.
              Speak these words over their heart, give them Your peace, and carry what they cannot carry. Amen.
            </Body>
            <Small muted>Take a minute or two. When you have prayed, let them know.</Small>
          </Card>
        ) : (
          <Body muted>They will be told that a brother or sister in Christ prayed for them. They will never know who.</Body>
        )}
        <ErrorText>{error}</ErrorText>
      </Screen>
    );
  }

  // Waiting for an answer.
  if (answerable) {
    return (
      <Screen
        footer={
          <>
            <Button
              label="I Will Pray"
              loading={busy === 'accept'}
              disabled={!!busy}
              onPress={() =>
                run('accept', async () => {
                  const ok = await acceptPing(ping.ping_id);
                  if (!ok) setNotice('Others are already praying for this request. Thank you for being ready.');
                  await load();
                })
              }
            />
            <Button
              label="Pass"
              variant="ghost"
              loading={busy === 'pass'}
              disabled={!!busy}
              onPress={() =>
                run('pass', async () => {
                  await passPing(ping.ping_id);
                  close();
                })
              }
            />
          </>
        }>
        {header}
        <CountdownBar startedAt={ping.pinged_at} endsAt={ping.expires_at} />
        {burden}
        <Small muted>Passing is fine. They are never told, and the request goes to someone else.</Small>
        <ReportLink
          open={reporting}
          onToggle={() => setReporting((v) => !v)}
          busy={busy === 'report'}
          onReport={(reason) =>
            run('report', async () => {
              await reportPing(ping.ping_id, reason);
              setNotice('Thank you. We will review this request.');
              setReporting(false);
              await load();
            })
          }
        />
        <ErrorText>{error}</ErrorText>
      </Screen>
    );
  }

  // Closed, passed or expired.
  const closedText =
    notice ??
    (ping.status === 'passed'
      ? 'You passed on this request. Someone else has been asked.'
      : ping.status === 'expired'
        ? 'The time to respond has passed, and the request went to others.'
        : 'Others are already praying for this request. Thank you for being ready.');
  return (
    <Screen footer={<Button label="Back to Prayer Room" variant="secondary" onPress={close} />}>
      {header}
      <Card>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
          <Ionicons name="heart-outline" size={20} color={colors.accent} />
          <Body style={{ flex: 1 }}>{closedText}</Body>
        </View>
      </Card>
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}

function ReportLink({
  open,
  onToggle,
  busy,
  onReport,
}: {
  open: boolean;
  onToggle: () => void;
  busy: boolean;
  onReport: (reason: ReportReason) => void;
}) {
  const styles = useStyles();
  return (
    <View style={{ gap: spacing.sm }}>
      <Pressable accessibilityRole="button" onPress={onToggle}>
        <Small muted style={{ textDecorationLine: 'underline' }}>
          {open ? 'Cancel report' : 'Report this request'}
        </Small>
      </Pressable>
      {open ? (
        <Card>
          <Small muted>What is wrong with it? Reporting also passes it.</Small>
          {REPORT_REASONS.map((r) => (
            <Pressable
              key={r.value}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => onReport(r.value)}
              style={({ pressed }) => [styles.reason, pressed && { opacity: 0.7 }]}>
              <Body>{r.label}</Body>
            </Pressable>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  scripture: { fontSize: 17, lineHeight: 28 },
  reason: { paddingVertical: spacing.sm, borderTopWidth: 1, borderColor: colors.border },
}));
