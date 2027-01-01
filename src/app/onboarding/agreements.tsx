import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { View } from 'react-native';

import { Body, Button, Card, Checkbox, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { spacing, useColors } from '@/constants/theme';
import { guidelinesSummary, links } from '@/lib/legal';
import { onboardingStep } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';

// Step 2: Terms of Service + Community Guidelines. The server refuses
// Wall posts until guidelines_version matches app_settings.guidelines_version.
export default function AgreementsStep() {
  const colors = useColors();
  const { session, guidelinesVersion, healthConsentAsked, refresh } = useSession();
  const [terms, setTerms] = useState(false);
  const [guidelines, setGuidelines] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function next() {
    if (!session) return;
    setSaving(true);
    setError(undefined);
    const now = new Date().toISOString();
    const { error: e } = await supabase
      .from('profiles')
      .update({ terms_accepted_at: now, guidelines_accepted_at: now, guidelines_version: guidelinesVersion })
      .eq('id', session.user.id);
    if (e) {
      setSaving(false);
      return setError('Could not save. Please try again.');
    }
    // Members who already answered the health step finish onboarding here.
    if (!healthConsentAsked) router.push('/onboarding/health');
    await refresh();
    setSaving(false);
  }

  const link = (label: string, url: string) => (
    <Small style={{ color: colors.accent }} onPress={() => WebBrowser.openBrowserAsync(url)} accessibilityRole="link">
      {label}
    </Small>
  );

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="I agree" onPress={next} loading={saving} disabled={!terms || !guidelines} />
        </>
      }>
      <Small muted>{onboardingStep(2)}</Small>
      <Title>A calm, safe place</Title>
      <Body muted>Shepherd stays peaceful because every member keeps these few promises.</Body>
      <Card>
        <Heading style={{ fontSize: 17 }}>Community Guidelines</Heading>
        {guidelinesSummary.map((g) => (
          <View key={g} style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Body style={{ color: colors.accent }}>•</Body>
            <Body style={{ flex: 1 }}>{g}</Body>
          </View>
        ))}
      </Card>
      <Checkbox checked={guidelines} onChange={setGuidelines}>
        <Body>I will follow the Community Guidelines.</Body>
        {link('Read the full guidelines', links.guidelines)}
      </Checkbox>
      <Checkbox checked={terms} onChange={setTerms}>
        <Body>I agree to the Terms of Service and Privacy Policy.</Body>
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          {link('Terms', links.terms)}
          {link('Privacy', links.privacy)}
        </View>
      </Checkbox>
    </Screen>
  );
}
