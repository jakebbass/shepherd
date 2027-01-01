import { router } from 'expo-router';

import { HealthConsentForm } from '@/components/health-consent-form';
import { onboardingStep } from '@/lib/onboarding';
import { purchasesAvailable } from '@/lib/purchases';
import { useSession } from '@/providers/session';

// Step 3. The membership offer follows. Where memberships can't be sold,
// finishing (agree or "Not now") ends onboarding and the root layout moves
// the member to the tabs.
export default function HealthStep() {
  const { queueMembershipOffer } = useSession();
  return (
    <HealthConsentForm
      step={onboardingStep(3)}
      beforeDone={queueMembershipOffer}
      onDone={() => {
        if (purchasesAvailable) router.replace('/onboarding/membership');
      }}
    />
  );
}
