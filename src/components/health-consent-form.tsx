import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { spacing, useColors } from '@/constants/theme';
import { healthConsent, links } from '@/lib/legal';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';

/**
 * Separate, opt-in consent for consumer health data (WA My Health My Data
 * Act, NV SB 370): first to collect it, then, on its own screen, to share it
 * with the AI services. Refuge needs both; nothing is saved until both are
 * given. Shown during onboarding and again before first Refuge use.
 * Declining never blocks the rest of the app.
 */
export function HealthConsentForm({
  onDone,
  beforeDone,
  step = 'REFUGE',
}: {
  onDone: (agreed: boolean) => void;
  /** Runs once the choice is saved but before the step is marked as seen. */
  beforeDone?: () => Promise<void>;
  step?: string;
}) {
  const colors = useColors();
  const { refresh, markHealthConsentAsked } = useSession();
  const [page, setPage] = useState<'collect' | 'share'>('collect');
  const [saving, setSaving] = useState<'agree' | 'decline' | null>(null);
  const [error, setError] = useState<string>();

  async function agree() {
    setSaving('agree');
    setError(undefined);
    let { error: rpcError } = await supabase.rpc('grant_health_consent', {
      p_version: healthConsent.version,
      p_sharing: true,
    });
    // PGRST202: the database doesn't take these until 20270101000000_health_sharing_consent.sql runs.
    if (rpcError?.code === 'PGRST202') ({ error: rpcError } = await supabase.rpc('grant_health_consent'));
    if (rpcError) {
      setSaving(null);
      setError(
        rpcError.message === 'update_app'
          ? 'This permission has been updated. Please update Shepherd, then try again.'
          : 'Could not save your choice. Please try again.',
      );
      return;
    }
    await beforeDone?.();
    await markHealthConsentAsked();
    await refresh();
    setSaving(null);
    onDone(true);
  }

  async function decline() {
    setSaving('decline');
    await beforeDone?.();
    await markHealthConsentAsked();
    setSaving(null);
    onDone(false);
  }

  const sharing = page === 'share';
  const copy = sharing ? healthConsent.sharing : healthConsent;

  return (
    <Screen
      key={page} // start the second screen at the top
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            label={copy.agree}
            onPress={sharing ? agree : () => setPage('share')}
            loading={saving === 'agree'}
            disabled={!!saving}
          />
          <Button label={healthConsent.decline} variant="ghost" onPress={decline} loading={saving === 'decline'} disabled={!!saving} />
        </>
      }>
      <Small muted>{`${step} · PERMISSION ${sharing ? 2 : 1} OF 2`}</Small>
      <Title>{copy.title}</Title>
      <Body muted>{copy.intro}</Body>
      <Card>
        {copy.points.map((p) => (
          <View key={p.heading} style={{ gap: spacing.xs, marginBottom: spacing.sm }}>
            <Heading style={{ fontSize: 17 }}>{p.heading}</Heading>
            <Body>{p.body}</Body>
          </View>
        ))}
      </Card>
      <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(links.healthPrivacy)}>
        <Small style={{ color: colors.accent }}>Read our Consumer Health Data Privacy Policy</Small>
      </Pressable>
    </Screen>
  );
}
