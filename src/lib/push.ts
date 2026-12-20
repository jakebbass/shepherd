import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { supabase } from './supabase';

// Pings should show even when the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let currentToken: string | null = null;

/**
 * Asks for notification permission (once), gets this device's Expo push token
 * and saves it to push_tokens for the signed-in member. Safe to call on every
 * launch: it only refreshes last_seen_at when the row already exists.
 * Returns the token, or null when push isn't possible (simulator, denied,
 * no EAS project id yet).
 */
export async function registerPushToken(userId: string): Promise<string | null> {
  if (!Device.isDevice) return null; // simulators can't receive push

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Prayer pings',
      // eslint-disable-next-line import/namespace -- exported via a re-export the lint resolver misses
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#5C6B45',
    });
  }

  const existing = await Notifications.getPermissionsAsync();
  let granted = existing.granted;
  if (!granted && existing.canAskAgain) {
    granted = (await Notifications.requestPermissionsAsync()).granted;
  }
  if (!granted) return null;

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    console.warn('[push] No EAS project id. Run `npx eas-cli@latest init` and set EAS_PROJECT_ID.');
    return null;
  }

  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  currentToken = token;

  // Members may insert their own token and update only last_seen_at (RLS).
  const { data: row } = await supabase
    .from('push_tokens')
    .select('id')
    .eq('expo_token', token)
    .maybeSingle();

  if (row) {
    await supabase.from('push_tokens').update({ last_seen_at: new Date().toISOString() }).eq('id', row.id);
  } else {
    const { error } = await supabase.from('push_tokens').insert({
      user_id: userId,
      expo_token: token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      device_name: Device.deviceName?.slice(0, 100) ?? null,
    });
    // 23505: this device's token still belongs to another account that didn't
    // sign out cleanly. GUESS: leave it; a server-side cleanup can reassign it.
    if (error && error.code !== '23505') console.warn('[push] could not save token', error.message);
  }
  return token;
}

/**
 * Remove this device's token before signing out, so the old account's pings
 * stop reaching this phone and the next person can claim the token. Looks the
 * token up again if this launch hasn't registered yet, and throws if the
 * delete fails so sign-out can stop and show an error instead.
 */
export async function unregisterPushToken() {
  let token = currentToken;
  if (!token && Device.isDevice) {
    const { granted } = await Notifications.getPermissionsAsync();
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (granted && projectId) token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  }
  if (!token) return;
  const { error } = await supabase.from('push_tokens').delete().eq('expo_token', token);
  if (error) throw new Error('Could not sign out this phone from prayer pings. Check your connection and try again.');
  currentToken = null;
}

type PushData = { type?: string; pingId?: string; requestId?: string };

function routeFor(data: PushData | undefined) {
  if (data?.type === 'ping' && data.pingId) return `/intercede/${data.pingId}` as const;
  if (data?.type === 'request' && data.requestId) return `/ping/${data.requestId}` as const;
  if (data?.type === 'moderation') return '/moderation' as const;
  return null;
}

/**
 * Opens the right screen from a push: a ping opens the intercessor's alert,
 * a requester update opens their tracker. A ping that arrives while the app is
 * open opens its alert straight away (spec: "In-App Modal"), so the
 * 3-minute window isn't spent finding it.
 */
export function usePushRouting(navigate: (path: string) => void) {
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const path = routeFor(response.notification.request.content.data as PushData);
    // Clear it so a later remount doesn't open the same screen again.
    Notifications.clearLastNotificationResponse();
    if (path) navigate(path);
  }, [response, navigate]);

  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener((n) => {
      const data = n.request.content.data as PushData;
      if (data?.type === 'ping') {
        const path = routeFor(data);
        if (path) navigate(path);
      }
    });
    return () => sub.remove();
  }, [navigate]);
}
