import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable } from 'react-native';

import { Body, Button, Card, ErrorText, Screen, Small, Title } from '@/components/ui';
import { useColors } from '@/constants/theme';
import { links } from '@/lib/legal';
import { noticeText } from '@/lib/wall';
import { useSession } from '@/providers/session';

// Moderation spec S7: shown instead of the app once an account is banned.
export default function BannedScreen() {
  const colors = useColors();
  const { signOut } = useSession();
  const [error, setError] = useState<string>();
  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Sign out" variant="secondary" onPress={() => signOut().catch((e) => setError(e?.message ?? 'Could not sign out.'))} />
          <Button label="Delete my account" variant="ghost" onPress={() => router.push('/delete-account')} />
        </>
      }>
      <Small muted>SHEPHERD</Small>
      <Title>Account closed</Title>
      <Card>
        <Body>
          {noticeText({ id: '', kind: 'banned', reason: null, until_at: null, created_at: '' }, links.supportEmail)}
        </Body>
        <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`mailto:${links.supportEmail}`)}>
          <Small style={{ color: colors.accent }}>{links.supportEmail}</Small>
        </Pressable>
      </Card>
    </Screen>
  );
}
