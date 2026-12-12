import { Body, Card, Screen, Small, Title } from '@/components/ui';

// Placeholder. Availability toggle and incoming pings come in the Pings step.
export default function PrayerRoomScreen() {
  return (
    <Screen edges={['top']}>
      <Small muted>PRAYER ROOM</Small>
      <Title>Stand in the gap</Title>
      <Card>
        <Body>When you are available to pray, a brother or sister’s request will reach you here.</Body>
        <Small muted>Coming in the Pings step.</Small>
      </Card>
    </Screen>
  );
}
