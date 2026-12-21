import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { useColors } from '@/constants/theme';
import { MembershipProvider } from '@/providers/membership';
import { SessionProvider, useSession } from '@/providers/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      <MembershipProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </MembershipProvider>
    </SessionProvider>
  );
}

function RootNavigator() {
  const colors = useColors();
  const { isLoading, session, profile, needsOnboarding } = useSession();
  const banned = profile?.status === 'banned';

  useEffect(() => {
    if (!isLoading) SplashScreen.hide();
  }, [isLoading]);

  if (isLoading) return null; // splash screen stays up

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>

      <Stack.Protected guard={!!session && banned}>
        <Stack.Screen name="banned" />
      </Stack.Protected>

      <Stack.Protected guard={!!session && !banned && needsOnboarding}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>

      <Stack.Protected guard={!!session && !banned && !needsOnboarding}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="health-consent" options={{ presentation: 'modal' }} />
        <Stack.Screen name="refuge/[requestId]" />
        <Stack.Screen name="intercede/[pingId]" options={{ presentation: 'fullScreenModal' }} />
        <Stack.Screen name="ping/[requestId]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="wall/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="blocked-authors" />
        <Stack.Screen name="moderation/index" />
        <Stack.Screen name="moderation/[itemId]" />
        <Stack.Screen name="membership" options={{ presentation: 'modal' }} />
      </Stack.Protected>

      {/* Reachable while onboarding or banned too: Apple requires deletion for every account. */}
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="delete-account" options={{ presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
  );
}
