import AsyncStorage from '@react-native-async-storage/async-storage';
import type { User } from '@supabase/supabase-js';
import { FunctionsHttpError } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';

import { SignInCancelled } from './auth';
import { supabase } from './supabase';

export class DeleteAccountError extends Error {}

const FALLBACK =
  'We could not delete your account just now. Check your connection and try again, or email support@truthshepherd.com.';

export function usesApple(user: User) {
  return (user.identities ?? []).some((i) => i.provider === 'apple') || user.app_metadata?.provider === 'apple';
}

/**
 * Apple requires apps to revoke Sign in with Apple when an account is deleted.
 * That needs a fresh authorization code, so Apple asks the member to confirm
 * with Face ID first. Returns null where Apple sign-in isn't available
 * (Android, or a member who never used Apple).
 */
async function appleAuthorizationCode(user: User): Promise<string | null> {
  if (Platform.OS !== 'ios' || !usesApple(user)) return null;
  if (!(await AppleAuthentication.isAvailableAsync())) return null;
  try {
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    return credential.authorizationCode ?? null;
  } catch (e: any) {
    if (e?.code === 'ERR_REQUEST_CANCELED') throw new SignInCancelled();
    throw e;
  }
}

/**
 * Deletes the signed-in member's account for good (server: delete-account
 * Edge Function), then clears this phone. keepWallPosts = true keeps their
 * live Wall posts, fully anonymous and no longer linked to anyone.
 * Throws SignInCancelled if they close the Apple sheet (nothing is deleted).
 */
export async function deleteMyAccount(user: User, keepWallPosts: boolean) {
  const appleCode = await appleAuthorizationCode(user);
  const { error } = await supabase.functions.invoke('delete-account', {
    body: { keep_wall_posts: keepWallPosts, apple_authorization_code: appleCode },
  });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new DeleteAccountError(payload?.message ?? FALLBACK);
    }
    throw new DeleteAccountError(FALLBACK);
  }

  // The account is gone on the server. Clear this phone: local session only
  // (the server session no longer exists), Google, and per-member flags.
  try {
    const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
    await GoogleSignin.signOut();
  } catch {
    // Not signed in with Google, or module unavailable.
  }
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('shepherd.') && k.includes(user.id));
  if (keys.length) await AsyncStorage.multiRemove(keys);
  await supabase.auth.signOut({ scope: 'local' });
}
