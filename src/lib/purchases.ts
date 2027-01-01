// RevenueCat: the store side of Shepherd membership (1-month free trial, then
// monthly or yearly at the price set in the store). The free month is the
// store's introductory offer.
//
// The RevenueCat app user id is always the Supabase user id, so webhooks can
// write profiles.entitlement_* (supabase/functions/revenuecat-webhook). The
// database, not this file, decides who may use Refuge, ask intercessors or
// post on the Wall (has_membership in 20261218090000_membership.sql).
import { Platform } from 'react-native';
import Purchases, {
  INTRO_ELIGIBILITY_STATUS,
  LOG_LEVEL,
  PACKAGE_TYPE,
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PurchasesPackage,
} from 'react-native-purchases';

import { env } from '@/lib/env';
import { supabase } from '@/lib/supabase';

/** RevenueCat entitlement that unlocks membership. Must match the dashboard. */
export const ENTITLEMENT_ID = 'member';

const apiKey = Platform.select({ ios: env.revenueCatIosKey, android: env.revenueCatAndroidKey }) ?? '';

/** False until Jake adds the RevenueCat public SDK key for this platform. */
export const purchasesAvailable = !!apiKey;

let configured = false;
let markConfigured = () => {};
const whenConfigured = new Promise<void>((resolve) => (markConfigured = resolve));

/** Configure once, logged in as this member. Later calls switch members. */
export async function identify(userId: string) {
  if (!purchasesAvailable) return;
  if (!configured) {
    if (__DEV__) Purchases.setLogLevel(LOG_LEVEL.WARN);
    Purchases.configure({ apiKey, appUserID: userId });
    configured = true;
    markConfigured();
    return;
  }
  await Purchases.logIn(userId);
}

/** On sign-out, so the next member on this phone doesn't inherit anything. */
export async function forget() {
  if (!configured) return;
  if (await Purchases.isAnonymous()) return;
  await Purchases.logOut().catch(() => {});
}

export const isEntitled = (info: CustomerInfo | null | undefined) => !!info?.entitlements.active[ENTITLEMENT_ID];

export function onCustomerInfo(listener: (info: CustomerInfo) => void) {
  if (!configured) return () => {};
  Purchases.addCustomerInfoUpdateListener(listener);
  return () => {
    Purchases.removeCustomerInfoUpdateListener(listener);
  };
}

export async function getCustomerInfo() {
  if (!configured) return null;
  return Purchases.getCustomerInfo();
}

export type Plan = {
  pkg: PurchasesPackage;
  kind: 'monthly' | 'annual';
  price: string;
  /** "1 month free" when this member can still get the store trial. */
  trial: string | null;
};

const describePeriod = (unit: string, n: number) => {
  const word = unit.toLowerCase();
  return n === 1 ? `1 ${word}` : `${n} ${word}s`;
};

/** Monthly and annual plans from the current RevenueCat offering. */
export async function getPlans(): Promise<Plan[]> {
  if (!purchasesAvailable) return [];
  // The screen can open before sign-in to RevenueCat finishes (reopening the app on the last sign-up step).
  await Promise.race([whenConfigured, new Promise((resolve) => setTimeout(resolve, 10_000))]);
  if (!configured) return [];
  const offerings = await Purchases.getOfferings();
  const pkgs = offerings.current?.availablePackages ?? [];
  const picked = pkgs.filter((p) => p.packageType === PACKAGE_TYPE.MONTHLY || p.packageType === PACKAGE_TYPE.ANNUAL);

  // iOS knows per Apple ID whether the free month was used; Google Play only
  // returns offers the account is eligible for.
  let eligible: Record<string, { status: INTRO_ELIGIBILITY_STATUS }> = {};
  if (Platform.OS === 'ios' && picked.length) {
    eligible = await Purchases.checkTrialOrIntroductoryPriceEligibility(picked.map((p) => p.product.identifier)).catch(
      () => ({}),
    );
  }

  return picked
    .map((pkg): Plan => {
      const intro = pkg.product.introPrice;
      const status = eligible[pkg.product.identifier]?.status;
      const canTrial =
        !!intro && intro.price === 0 && (Platform.OS !== 'ios' || status !== INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_INELIGIBLE);
      return {
        pkg,
        kind: pkg.packageType === PACKAGE_TYPE.ANNUAL ? 'annual' : 'monthly',
        price: pkg.product.priceString,
        trial: canTrial && intro ? `${describePeriod(intro.periodUnit, intro.periodNumberOfUnits * intro.cycles)} free` : null,
      };
    })
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'annual' ? -1 : 1));
}

export type PurchaseOutcome = 'purchased' | 'cancelled';

export async function buy(plan: Plan): Promise<PurchaseOutcome> {
  try {
    const { customerInfo } = await Purchases.purchasePackage(plan.pkg);
    await syncWithServer();
    return isEntitled(customerInfo) ? 'purchased' : 'cancelled';
  } catch (e) {
    if ((e as { userCancelled?: boolean | null }).userCancelled) return 'cancelled';
    throw e;
  }
}

/**
 * The store or RevenueCat didn't answer in time. The purchase may still have gone through: it finishes by itself
 * in the background or the next time the app opens.
 */
export const isStillProcessing = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  return (
    code === PURCHASES_ERROR_CODE.NETWORK_ERROR ||
    code === PURCHASES_ERROR_CODE.OFFLINE_CONNECTION_ERROR ||
    code === PURCHASES_ERROR_CODE.UNKNOWN_BACKEND_ERROR
  );
};

/** Restore Purchases (required by Apple). True if a membership was found. */
export async function restore(): Promise<boolean> {
  const info = await Purchases.restorePurchases();
  await syncWithServer();
  return isEntitled(info);
}

/** Opens the App Store / Google Play subscription page. */
export async function manageSubscription() {
  await Purchases.showManageSubscriptions();
}

/** Ask the server to re-read RevenueCat now instead of waiting for the webhook. */
export async function syncWithServer() {
  const { error } = await supabase.functions.invoke('revenuecat-webhook', { body: { sync: true } });
  if (error) console.warn('[purchases] sync', error.message);
}
