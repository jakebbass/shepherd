import { router } from 'expo-router';
import { useState } from 'react';

import { Body, Button, Card, ErrorText, Screen, Small, Title } from '@/components/ui';
import { checkAge, type AgeResult } from '@/lib/age';
import { links } from '@/lib/legal';
import { useAgeCheck } from '@/providers/age-check';
import { useSession } from '@/providers/session';

// Only shown where Apple says an age law (such as Texas SB 2420) covers this person.
export default function AgeCheckScreen() {
  const { pass } = useAgeCheck();
  const { session } = useSession();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AgeResult>();

  async function check() {
    setBusy(true);
    const next = await checkAge();
    setBusy(false);
    if (next === 'ok') return pass();
    setResult(next);
  }

  const deleteAccount = session ? (
    <Button label="Delete my account" variant="ghost" onPress={() => router.push('/delete-account')} />
  ) : null;

  if (result === 'under13') {
    return (
      <Screen footer={deleteAccount}>
        <Small muted>SHEPHERD</Small>
        <Title>Shepherd is for ages 13 and up</Title>
        <Body>Thank you for wanting to pray with us. You can’t use Shepherd yet, but we hope you’ll come back when you’re older.</Body>
        <Body muted>If your age range is wrong, a parent or guardian can write to {links.supportEmail}.</Body>
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{result === 'failed' ? 'Apple could not share your age range. Check that you are signed in to your Apple Account, then try again.' : undefined}</ErrorText>
          <Button label={result ? 'Try again' : 'Continue'} onPress={check} loading={busy} />
          {deleteAccount}
        </>
      }>
      <Small muted>SHEPHERD</Small>
      <Title>A quick age check</Title>
      <Body>The law where you live asks apps to check age ranges. Shepherd is for people 13 and older.</Body>
      <Body muted>Apple will ask to share your age range, not your birthday. We use it only on this phone and don’t keep it.</Body>
      {result === 'notShared' ? (
        <Card>
          <Body>We need your age range to continue.</Body>
          <Small muted>
            If Apple doesn’t ask again, open the Settings app, tap your name, then Personal Information, then Age Range
            for Apps. Choose Shepherd, then Share Age Range Again.
          </Small>
        </Card>
      ) : null}
    </Screen>
  );
}
