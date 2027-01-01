import { router } from 'expo-router';

import { MembershipOffer } from '@/components/membership-offer';

export default function MembershipScreen() {
  return <MembershipOffer onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
