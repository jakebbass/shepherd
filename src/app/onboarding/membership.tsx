import { useEffect } from 'react';

import { MembershipOffer } from '@/components/membership-offer';
import { onboardingStep } from '@/lib/onboarding';
import { useMembership } from '@/providers/membership';
import { useSession } from '@/providers/session';

// Step 4. Buying or "Not now" ends onboarding and the root layout moves the
// member to the tabs. Nobody has to subscribe to join.
export default function MembershipStep() {
  const { finishMembershipOffer } = useSession();
  const { server, storeEntitled } = useMembership();
  const subscribed = storeEntitled || !!server?.entitlement_active;

  // Already a member (for example, signing in on a new phone): nothing to offer.
  useEffect(() => {
    if (subscribed) finishMembershipOffer();
  }, [subscribed, finishMembershipOffer]);

  return <MembershipOffer step={onboardingStep(4)} onClose={finishMembershipOffer} />;
}
