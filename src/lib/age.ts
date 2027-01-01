import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getRequiredRegulatoryFeaturesAsync,
  isEligibleForAgeFeaturesAsync,
  requestAgeRangeAsync,
} from 'expo-age-range';
import { Platform } from 'react-native';

// Texas (SB 2420) and similar laws: where Apple says the law covers this
// person, ask Apple for their age range before sign-in. Everyone else never
// sees it. The age range stays on the phone; only "passed" is remembered.
// Android needs its own flow (Play Age Signals) before a Google Play launch.

const PASSED_KEY = 'shepherd.ageCheckPassed';
const MIN_AGE = 13;
const TIMEOUT_MS = 4000;

export type AgeResult = 'ok' | 'under13' | 'notShared' | 'failed';

async function regulated(): Promise<boolean> {
  const features = await getRequiredRegulatoryFeaturesAsync(); // iOS 26.4+
  if (features) return features.includes('declaredAgeRangeRequired');
  return (await isEligibleForAgeFeaturesAsync()) === true; // iOS 26.2+
}

/** Whether to ask for an age range before going on. Never blocks the app when Apple can't answer. */
export async function ageCheckRequired(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    if ((await AsyncStorage.getItem(PASSED_KEY)) === '1') return false;
    return await Promise.race([
      regulated(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), TIMEOUT_MS)),
    ]);
  } catch (e) {
    console.warn('[age] could not check', e instanceof Error ? e.message : e);
    return false;
  }
}

/** Shows Apple's "share your age range" sheet. */
export async function checkAge(): Promise<AgeResult> {
  try {
    // The Texas age groups: under 13, 13-15, 16-17, 18 and over.
    const { lowerBound, upperBound } = await requestAgeRangeAsync({ threshold1: MIN_AGE, threshold2: 16, threshold3: 18 });
    if (lowerBound == null && upperBound == null) return 'failed';
    if (lowerBound == null || lowerBound < MIN_AGE) return 'under13';
    await AsyncStorage.setItem(PASSED_KEY, '1').catch(() => {});
    return 'ok';
  } catch (e) {
    return (e as { code?: string })?.code === 'ERR_AGE_RANGE_USER_DECLINED' ? 'notShared' : 'failed';
  }
}
