import { Redirect, router } from 'expo-router';
import { useState } from 'react';

import { Body, Button, ErrorText, Field, Screen, Small, Title } from '@/components/ui';
import { onboardingStep } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';

// Step 1: first name (and optional last initial, used only if the
// member later chooses to show their name on the Wall, e.g. "Sarah M.").
export default function NameStep() {
  const { session, profile, suggestedFirstName, membershipOfferPending, refresh } = useSession();
  const [firstName, setFirstName] = useState(profile?.first_name ?? suggestedFirstName ?? '');
  const [lastInitial, setLastInitial] = useState(profile?.last_initial ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const name = firstName.trim();
  const valid = name.length >= 1 && name.length <= 40 && (lastInitial === '' || /^[A-Za-z]$/.test(lastInitial));

  async function next() {
    if (!session) return;
    setSaving(true);
    setError(undefined);
    const { error: e } = await supabase
      .from('profiles')
      .update({ first_name: name, last_initial: lastInitial ? lastInitial.toUpperCase() : null })
      .eq('id', session.user.id);
    setSaving(false);
    if (e) return setError('Could not save your name. Please try again.');
    await refresh();
    router.push('/onboarding/agreements');
  }

  // The app was closed on the last step: go back to it instead of starting over.
  if (membershipOfferPending) return <Redirect href="/onboarding/membership" />;

  return (
    <Screen footer={<><ErrorText>{error}</ErrorText><Button label="Continue" onPress={next} loading={saving} disabled={!valid} /></>}>
      <Small muted>{onboardingStep(1)}</Small>
      <Title>Welcome, brother or sister</Title>
      <Body muted>
        What should we call you? Your name stays private. On the Wall you appear as “A brother or sister in Christ”
        unless you choose otherwise in Settings.
      </Body>
      <Field label="First name" value={firstName} onChangeText={setFirstName} autoComplete="given-name" textContentType="givenName" maxLength={40} autoFocus={!firstName} />
      <Field
        label="Last initial (optional)"
        value={lastInitial}
        onChangeText={(t) => setLastInitial(t.replace(/[^A-Za-z]/g, '').slice(0, 1))}
        autoCapitalize="characters"
        maxLength={1}
      />
    </Screen>
  );
}
