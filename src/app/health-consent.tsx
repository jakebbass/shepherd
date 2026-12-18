import { router } from 'expo-router';

import { HealthConsentForm } from '@/components/health-consent-form';

// Same consent, opened from the Refuge tab or Settings after onboarding.
export default function HealthConsentModal() {
  return <HealthConsentForm onDone={() => router.back()} />;
}
