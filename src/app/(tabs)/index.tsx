import { Body, Card, Screen, Small, Title } from '@/components/ui';
import { useSession } from '@/providers/session';

// Placeholder. The Wall feed (get_wall_feed, Amen, report/block) comes in a later step.
export default function WallScreen() {
  const { profile } = useSession();
  return (
    <Screen edges={['top']}>
      <Small muted>THE WALL</Small>
      <Title>Peace be with you, {profile?.first_name}</Title>
      <Card>
        <Body>Testimonies, Scripture and answered prayers from the family will appear here.</Body>
        <Small muted>Coming in the Wall step.</Small>
      </Card>
    </Screen>
  );
}
