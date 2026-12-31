import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';

import { env } from './env';
import { supabase } from './supabase';

/** Thrown when the person closes a sign-in sheet; screens ignore it quietly. */
export class SignInCancelled extends Error {}

export type SignInResult = { suggestedFirstName?: string };

// ---------------------------------------------------------------------------
// Sign in with Apple (iOS). Supabase checks the nonce: Apple gets its SHA-256,
// Supabase gets the raw value.
// ---------------------------------------------------------------------------
export async function appleSignInAvailable() {
  return Platform.OS === 'ios' && (await AppleAuthentication.isAvailableAsync());
}

export async function signInWithApple(): Promise<SignInResult> {
  const rawNonce = Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
  } catch (e: any) {
    if (e?.code === 'ERR_REQUEST_CANCELED') throw new SignInCancelled();
    throw e;
  }
  if (!credential.identityToken) throw new Error('Apple did not return an identity token.');
  const { error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
    nonce: rawNonce,
  });
  if (error) throw error;
  // Apple shares the name only on the very first sign-in, so pass it along
  // to prefill onboarding.
  return { suggestedFirstName: credential.fullName?.givenName ?? undefined };
}

// ---------------------------------------------------------------------------
// Google (iOS + Android) with the native Google Sign-In SDK, then Supabase
// signInWithIdToken. The free SDK can't set a nonce, so "Skip nonce checks"
// must be on for the Google provider in Supabase (see SETUP.md).
// Loaded lazily so the app still runs where the native module is missing.
// ---------------------------------------------------------------------------
let googleConfigured = false;

export function googleSignInConfigured() {
  return Boolean(env.googleWebClientId && (Platform.OS !== 'ios' || env.googleIosClientId));
}

export async function signInWithGoogle(): Promise<SignInResult> {
  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = await import(
    '@react-native-google-signin/google-signin'
  );
  if (!googleConfigured) {
    GoogleSignin.configure({
      webClientId: env.googleWebClientId, // Supabase verifies tokens issued to this client
      iosClientId: env.googleIosClientId || undefined,
      scopes: ['profile', 'email'],
    });
    googleConfigured = true;
  }
  try {
    if (Platform.OS === 'android') await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) throw new SignInCancelled();
    const idToken = response.data.idToken;
    if (!idToken) throw new Error('Google did not return an ID token.');
    const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken });
    if (error) throw error;
    return { suggestedFirstName: response.data.user.givenName ?? undefined };
  } catch (e) {
    if (e instanceof SignInCancelled) throw e;
    if (isErrorWithCode(e) && (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS)) {
      throw new SignInCancelled();
    }
    throw e;
  }
}

async function signOutOfGoogle() {
  try {
    const { GoogleSignin } = await import('@react-native-google-signin/google-signin');
    if (googleConfigured) await GoogleSignin.signOut();
  } catch {
    // Not signed in with Google, or module unavailable: nothing to do.
  }
}

// ---------------------------------------------------------------------------
// Email one-time code. The Supabase "Magic Link" email template must show
// {{ .Token }} (see SETUP.md), otherwise people get a link instead of a code.
// ---------------------------------------------------------------------------
export async function sendEmailCode(email: string) {
  const { error } = await supabase.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function verifyEmailCode(email: string, code: string) {
  const { error } = await supabase.auth.verifyOtp({
    email: email.trim().toLowerCase(),
    token: code.trim(),
    type: 'email',
  });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// App Review. Apple's and Google's reviewers can't receive our email codes, so
// this one address signs in with a password instead. The account and its
// password live only in Supabase and the store's review notes (SETUP.md 9b);
// it is an ordinary member with no extra rights.
// ---------------------------------------------------------------------------
const REVIEW_EMAIL = 'appreview@truthshepherd.com';

export const usesPassword = (email: string) => email.trim().toLowerCase() === REVIEW_EMAIL;

export async function signInWithPassword(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw error;
}

export async function signOut() {
  await signOutOfGoogle();
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/** Turns Supabase / provider errors into a calm sentence for the screen. */
export function friendlyAuthError(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? '';
  if (/rate limit|too many/i.test(msg)) return 'Too many tries. Please wait a minute and try again.';
  if (/expired|invalid.*(otp|token)|token.*invalid/i.test(msg)) return 'That code is not valid or has expired. Please request a new one.';
  if (/invalid login credentials/i.test(msg)) return 'That password is not right. Please try again.';
  if (/network|fetch/i.test(msg)) return 'Could not reach Shepherd. Check your connection and try again.';
  if (/provider is not enabled|unsupported provider/i.test(msg)) return 'This sign-in method is not turned on yet.';
  return msg || 'Something went wrong. Please try again.';
}
