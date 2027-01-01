import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { useColors } from '@/constants/theme';
import { AgeCheckProvider, useAgeCheck } from '@/providers/age-check';
import { MembershipProvider } from '@/providers/membership';
import { SessionProvider, useSession } from '@/providers/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <AgeCheckProvider>
      <SessionProvider>
        <MembershipProvider>
          <StatusBar style="auto" />
          <RootNavigator />
        </MembershipProvider>
      </SessionProvider>
    </AgeCheckProvider>
  );
}

function RootNavigator() {
  const colors = useColors();
  const { required: ageCheck } = useAgeCheck();
  const { isLoading: sessionLoading, session, profile, needsOnboarding } = useSession();
  const isLoading = sessionLoading || ageCheck === null;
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
      <Stack.Protected guard={!!ageCheck}>
        <Stack.Screen name="age-check" />
      </Stack.Protected>

      <Stack.Protected guard={!ageCheck && !session}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>

      <Stack.Protected guard={!ageCheck && !!session && banned}>
        <Stack.Screen name="banned" />
      </Stack.Protected>

      <Stack.Protected guard={!ageCheck && !!session && !banned && needsOnboarding}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>

      <Stack.Protected guard={!ageCheck && !!session && !banned && !needsOnboarding}>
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

      {/* Reachable while onboarding, banned or stopped by the age check too: Apple requires deletion for every account. */}
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="delete-account" options={{ presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
  );
}
