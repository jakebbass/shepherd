import { router } from 'expo-router';
import { View } from 'react-native';

import { Body, Button, Card, CrisisBanner, Screen, Small, Title } from '@/components/ui';
import { useSession } from '@/providers/session';

// Placeholder intake. The Sword only collects anything once the member has
// given health-data consent; the `sword` Edge Function re-checks it server-side
// with has_health_consent().
export default function SwordScreen() {
  const { hasHealthConsent } = useSession();
  return (
    <View style={{ flex: 1 }}>
      <Screen edges={['top']}>
        <Small muted>EPHESIANS 6:17</Small>
        <Title>The Sword of the Spirit</Title>
        {hasHealthConsent ? (
          <Card>
            <Body>Speak or type your burden, and receive Scripture and a prayer in moments.</Body>
            <Small muted>Voice and text intake arrive in the Sword step.</Small>
          </Card>
        ) : (
          <Card>
            <Body>
              Before you share a burden, we need your permission to handle what you tell us, because it may include
              health information.
            </Body>
            <Button label="Review and decide" onPress={() => router.push('/health-consent')} />
          </Card>
        )}
      </Screen>
      <CrisisBanner />
    </View>
  );
}
