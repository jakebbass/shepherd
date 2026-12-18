import { router } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';

import { forget, getCustomerInfo, identify, isEntitled, onCustomerInfo, syncWithServer } from '@/lib/purchases';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';

/** What the server says (my_membership()). */
export type ServerMembership = {
  enforced: boolean;
  has_access: boolean;
  intercession_requires_membership: boolean;
  entitlement_active: boolean;
  expires_at: string | null;
  trial_ends_at: string | null;
  product: string | null;
  period: string | null;
  will_renew: boolean | null;
  billing_issue: boolean;
};

type MembershipState = {
  loading: boolean;
  server: ServerMembership | null;
  /** The store says they're a member (may be ahead of the server for a few seconds). */
  storeEntitled: boolean;
  /** May use Refuge, ask intercessors and post on the Wall. */
  hasAccess: boolean;
  /** May be in the intercessor pool. */
  canIntercede: boolean;
  refresh: () => Promise<void>;
  /** True if they have access; otherwise opens the membership screen and returns false. */
  requireAccess: () => boolean;
};

const MembershipContext = createContext<MembershipState | null>(null);

export function useMembership() {
  const value = use(MembershipContext);
  if (!value) throw new Error('useMembership must be used inside <MembershipProvider>');
  return value;
}

export const openMembership = () => router.push('/membership');

export function MembershipProvider({ children }: PropsWithChildren) {
  const { session } = useSession();
  const userId = session?.user.id;
  const [server, setServer] = useState<{ userId: string; value: ServerMembership | null } | null>(null);
  // Tagged with the member's id so a sign-out never carries it to the next account.
  const [store, setStore] = useState<{ userId: string; entitled: boolean } | null>(null);
  const lastSynced = useRef<boolean | null>(null);

  const load = useCallback(async (id: string) => {
    const { data, error } = await supabase.rpc('my_membership').maybeSingle();
    if (error) console.warn('[membership]', error.message);
    setServer({ userId: id, value: (data as ServerMembership | null) ?? null });
    return (data as ServerMembership | null) ?? null;
  }, []);

  // Sign in / out of RevenueCat with the Supabase user, and follow store changes
  // (renewals, cancellations, purchases made on another device).
  useEffect(() => {
    if (!userId) {
      lastSynced.current = null;
      forget().catch(() => {});
      return;
    }
    let live = true;
    let unsubscribe = () => {};
    (async () => {
      const serverNow = await load(userId);
      try {
        await identify(userId);
        if (!live) return;
        const info = await getCustomerInfo();
        const entitled = isEntitled(info);
        setStore({ userId, entitled });
        lastSynced.current = entitled;
        // The store and the server disagree (e.g. a webhook is late): re-sync.
        if (info && serverNow && entitled !== serverNow.entitlement_active) {
          await syncWithServer();
          if (live) await load(userId);
        }
        unsubscribe = onCustomerInfo(async (next) => {
          const now = isEntitled(next);
          setStore({ userId, entitled: now });
          if (now !== lastSynced.current) {
            lastSynced.current = now;
            await syncWithServer();
            await load(userId);
          }
        });
      } catch (e) {
        console.warn('[membership] RevenueCat', (e as Error).message);
      }
    })();
    return () => {
      live = false;
      unsubscribe();
    };
  }, [userId, load]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const info = await getCustomerInfo().catch(() => null);
    if (info) setStore({ userId, entitled: isEntitled(info) });
    await load(userId);
  }, [userId, load]);

  const value = useMemo<MembershipState>(() => {
    const current = server && server.userId === userId ? server.value : null;
    const storeEntitled = !!store && store.userId === userId && store.entitled;
    // If the server can't be reached, don't lock anyone out here: the
    // database still enforces access on every request.
    const hasAccess = !current || current.has_access || storeEntitled;
    const canIntercede = !current?.intercession_requires_membership || hasAccess;
    return {
      loading: !!userId && !(server && server.userId === userId),
      server: current,
      storeEntitled,
      hasAccess,
      canIntercede,
      refresh,
      requireAccess: () => {
        if (hasAccess) return true;
        openMembership();
        return false;
      },
    };
  }, [server, userId, store, refresh]);

  return <MembershipContext value={value}>{children}</MembershipContext>;
}
