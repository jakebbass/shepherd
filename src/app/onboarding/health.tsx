import { HealthConsentForm } from '@/components/health-consent-form';

// Step 3 of 3. Finishing (agree or "Not now") marks the step as seen, which
// ends onboarding and the root layout moves the member to the tabs.
export default function HealthStep() {
  return <HealthConsentForm onDone={() => {}} />;
}
