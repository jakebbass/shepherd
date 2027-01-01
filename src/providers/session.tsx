import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';

import { signOut as authSignOut } from '@/lib/auth';
import { purchasesAvailable } from '@/lib/purchases';
import { unregisterPushToken } from '@/lib/push';
import { supabase } from '@/lib/supabase';

export type Profile = {
  id: string;
  first_name: string | null;
  last_initial: string | null;
  status: 'active' | 'banned';
  role: 'member' | 'moderator' | 'admin';
  terms_accepted_at: string | null;
  guidelines_accepted_at: string | null;
  guidelines_version: number | null;
  is_available_to_pray: boolean;
  notify_pings: boolean;
  notify_request_updates: boolean;
  notify_moderation: boolean;
};

type SessionState = {
  isLoading: boolean;
  session: Session | null;
  profile: Profile | null;
  /** Current Community Guidelines version from app_settings. */
  guidelinesVersion: number;
  hasHealthConsent: boolean;
  /** The member has seen the health-data consent step (agreed or chose "Not now"). */
  healthConsentAsked: boolean;
  /** New members see the membership offer once, as the last step of sign-up. */
  membershipOfferPending: boolean;
  needsOnboarding: boolean;
  /** First name from Apple/Google, used to prefill onboarding. */
  suggestedFirstName?: string;
  setSuggestedFirstName: (name?: string) => void;
  refresh: () => Promise<void>;
  markHealthConsentAsked: () => Promise<void>;
  /** Call before the health step is marked as asked, so sign-up doesn't end without the offer. */
  queueMembershipOffer: () => Promise<void>;
  finishMembershipOffer: () => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

export function useSession() {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}

const askedKey = (userId: string) => `shepherd.healthConsentAsked.${userId}`;
// Only set during sign-up, so members from before this step never see it.
const offerKey = (userId: string) => `shepherd.membershipOfferPending.${userId}`;

async function loadMember(userId: string) {
  const [p, s, c, asked, offer] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, first_name, last_initial, status, role, terms_accepted_at, guidelines_accepted_at, guidelines_version, is_available_to_pray, notify_pings, notify_request_updates, notify_moderation')
      .eq('id', userId)
      .maybeSingle(),
    supabase.from('app_settings').select('guidelines_version').maybeSingle(),
    supabase.rpc('has_health_consent'),
    AsyncStorage.getItem(askedKey(userId)),
    AsyncStorage.getItem(offerKey(userId)),
  ]);
  if (p.error) console.warn('[session] profile', p.error.message);
  // If the consent function can't be reached, treat it as "no consent".
  if (c.error) console.warn('[session] has_health_consent', c.error.message);
  const consented = c.data === true;
  return {
    userId,
    profile: (p.data as Profile | null) ?? null,
    hasHealthConsent: consented,
    healthConsentAsked: consented || asked === '1',
    membershipOfferPending: purchasesAvailable && offer === '1',
    guidelinesVersion: (s.data?.guidelines_version as number | undefined) ?? 1,
  };
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  // Everything loaded for one member, tagged with their id so a sign-out or
  // account switch never shows the previous member's data.
  const [loaded, setLoaded] = useState<{
    userId: string;
    profile: Profile | null;
    hasHealthConsent: boolean;
    healthConsentAsked: boolean;
    membershipOfferPending: boolean;
    guidelinesVersion: number;
  } | null>(null);
  const [guidelinesVersion, setGuidelinesVersion] = useState(1);
  const [suggestedFirstName, setSuggestedFirstName] = useState<string>();

  const userId = session?.user.id;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => sub.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const member = await loadMember(userId);
    setGuidelinesVersion(member.guidelinesVersion);
    setLoaded(member);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadMember(userId).then((member) => {
      if (!live) return;
      setGuidelinesVersion(member.guidelinesVersion);
      setLoaded(member);
    });
    return () => {
      live = false;
    };
  }, [userId]);

  const markHealthConsentAsked = useCallback(async () => {
    if (!userId) return;
    await AsyncStorage.setItem(askedKey(userId), '1');
    setLoaded((prev) => (prev && prev.userId === userId ? { ...prev, healthConsentAsked: true } : prev));
  }, [userId]);

  const queueMembershipOffer = useCallback(async () => {
    if (!userId || !purchasesAvailable) return;
    await AsyncStorage.setItem(offerKey(userId), '1');
    setLoaded((prev) => (prev && prev.userId === userId ? { ...prev, membershipOfferPending: true } : prev));
  }, [userId]);

  const finishMembershipOffer = useCallback(async () => {
    if (!userId) return;
    await AsyncStorage.removeItem(offerKey(userId)).catch(() => {});
    setLoaded((prev) => (prev && prev.userId === userId ? { ...prev, membershipOfferPending: false } : prev));
  }, [userId]);

  const signOut = useCallback(async () => {
    // Must succeed first: otherwise this phone keeps getting the old account's pings.
    await unregisterPushToken();
    await authSignOut();
  }, []);

  const value = useMemo<SessionState>(() => {
    const current = loaded && loaded.userId === userId ? loaded : null;
    const profile = current?.profile ?? null;
    const healthConsentAsked = current?.healthConsentAsked ?? false;
    const membershipOfferPending = current?.membershipOfferPending ?? false;
    const agreementsDone =
      !!profile?.terms_accepted_at &&
      !!profile?.guidelines_accepted_at &&
      (profile?.guidelines_version ?? 0) >= guidelinesVersion;
    return {
      isLoading: !authReady || (!!session && !current),
      session,
      profile,
      guidelinesVersion,
      hasHealthConsent: current?.hasHealthConsent ?? false,
      healthConsentAsked,
      membershipOfferPending,
      needsOnboarding:
        !!session && (!profile?.first_name || !agreementsDone || !healthConsentAsked || membershipOfferPending),
      suggestedFirstName,
      setSuggestedFirstName,
      refresh,
      markHealthConsentAsked,
      queueMembershipOffer,
      finishMembershipOffer,
      signOut,
    };
  }, [authReady, session, userId, loaded, guidelinesVersion, suggestedFirstName, refresh, markHealthConsentAsked, queueMembershipOffer, finishMembershipOffer, signOut]);

  return <SessionContext value={value}>{children}</SessionContext>;
}
