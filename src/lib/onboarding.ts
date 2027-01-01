import { purchasesAvailable } from '@/lib/purchases';

/** "STEP 2 OF 4". The membership offer is only a step where memberships can be sold. */
export const onboardingStep = (n: number) => `STEP ${n} OF ${purchasesAvailable ? 4 : 3}`;
