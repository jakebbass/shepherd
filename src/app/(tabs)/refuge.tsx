import { useFocusEffect, router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { VoiceRecorder } from '@/components/refuge/voice-recorder';
import { Body, Button, Card, CrisisBanner, ErrorText, Field, Screen, Small, Title } from '@/components/ui';
import { makeStyles, radius, spacing, useColors } from '@/constants/theme';
import {
  formatNextUse,
  getRefugeQuota,
  RefugeError,
  type RefugeQuota,
  submitTypedBurden,
  submitVoiceBurden,
} from '@/lib/refuge';
import { openMembership, useMembership } from '@/providers/membership';
import { useSession } from '@/providers/session';

type Mode = 'voice' | 'text';

// V1 spec, Screen 2. Nothing is recorded or sent until the member has given
// health-data consent; the `refuge` Edge Function re-checks consent and the
// daily limit server-side before it processes anything.
export default function RefugeScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { session, hasHealthConsent, refresh } = useSession();
  const membership = useMembership();
  const [mode, setMode] = useState<Mode>('voice');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<RefugeQuota | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (hasHealthConsent) getRefugeQuota().then(setQuota);
    }, [hasHealthConsent]),
  );

  const run = async (send: () => ReturnType<typeof submitTypedBurden>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await send();
      setText('');
      router.push({ pathname: '/refuge/[requestId]', params: { requestId: result.request_id } });
      getRefugeQuota().then(setQuota);
    } catch (e) {
      const err = e instanceof RefugeError ? e : new RefugeError('server_error', 'Something went wrong. Please try again.');
      setError(err.message);
      if (err.code === 'health_consent_required') refresh();
      if (err.code === 'refuge_limit') getRefugeQuota().then(setQuota);
      if (err.code === 'subscription_required') {
        membership.refresh();
        openMembership();
      }
    } finally {
      setBusy(false);
    }
  };

  const atLimit = quota !== null && quota.uses_left <= 0;

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={['top']}>
        <Small muted>PSALM 46:1</Small>
        <Title>Refuge</Title>
        <Body muted>God is our refuge and strength, a very present help in trouble.</Body>

        {!membership.hasAccess ? (
          <Card>
            <Body>Refuge is part of Shepherd membership. Your first month is free.</Body>
            <Small muted>If you are in danger right now, call 911 or text 988.</Small>
            <Button label="See membership" onPress={openMembership} />
          </Card>
        ) : !hasHealthConsent ? (
          <Card>
            <Body>
              Before you share a burden, we need your permission to handle what you tell us, because it may include
              health information.
            </Body>
            <Button label="Review and decide" onPress={() => router.push('/health-consent')} />
          </Card>
        ) : busy ? (
          <Card style={styles.loading}>
            <ActivityIndicator color={colors.accent} size="large" />
            <Body muted style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">
              Anchoring in WEB Scripture &amp; Drafting Holy Spirit Prayer...
            </Body>
          </Card>
        ) : atLimit ? (
          <Card>
            <Body>You&apos;ve used Refuge {quota.daily_limit} times today.</Body>
            <Small muted>
              {quota.next_use_at ? `You can use it again at ${formatNextUse(quota.next_use_at)}.` : 'You can use it again tomorrow.'}{' '}
              Scripture and the prayers you saved are always here for you.
            </Small>
          </Card>
        ) : (
          <>
            <View style={styles.toggle} accessibilityRole="tablist">
              {(['voice', 'text'] as const).map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === m }}
                  onPress={() => {
                    setMode(m);
                    setError(null);
                  }}
                  style={[styles.toggleItem, mode === m && styles.toggleOn]}>
                  <Small style={{ color: mode === m ? colors.accentText : colors.textMuted, fontWeight: '600' }}>
                    {m === 'voice' ? 'Voice Note' : 'Type Request'}
                  </Small>
                </Pressable>
              ))}
            </View>

            <Card>
              {mode === 'voice' ? (
                <VoiceRecorder busy={busy} onSubmit={(uri) => run(() => submitVoiceBurden(session!.user.id, uri))} />
              ) : (
                <View style={{ gap: spacing.md }}>
                  <Field
                    label="Your burden"
                    multiline
                    value={text}
                    onChangeText={setText}
                    maxLength={5000}
                    placeholder="What are you facing right now? (e.g., anxiety, fear, marriage trial, grief)..."
                    style={{ minHeight: 160, textAlignVertical: 'top' }}
                  />
                  <Button label="Submit Request" onPress={() => run(() => submitTypedBurden(text))} disabled={text.trim().length < 3} />
                </View>
              )}
            </Card>
            {quota ? (
              <Small muted style={{ textAlign: 'center' }}>
                {quota.uses_left} of {quota.daily_limit} left today
              </Small>
            ) : null}
          </>
        )}
        <ErrorText>{error}</ErrorText>
      </Screen>
      <CrisisBanner />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  loading: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xxl },
  toggle: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.pill, padding: 4 },
  toggleItem: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.pill },
  toggleOn: { backgroundColor: colors.accent },
}));
