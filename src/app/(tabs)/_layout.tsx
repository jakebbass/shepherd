import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useCallback, useEffect } from 'react';
import { Pressable, View, type ColorValue } from 'react-native';

import { makeStyles, useColors } from '@/constants/theme';
import { registerPushToken, usePushRouting } from '@/lib/push';
import { useSession } from '@/providers/session';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const icon = (name: IconName) =>
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={color as string} size={size} />;
  };

export default function TabsLayout() {
  const colors = useColors();
  const styles = useStyles();
  const { session } = useSession();
  const userId = session?.user.id;

  // Save this device's push token once the member is fully signed in.
  useEffect(() => {
    if (!userId) return;
    registerPushToken(userId).catch((e) => console.warn('[push]', e?.message ?? e));
  }, [userId]);

  // Tapping a ping or request push opens its screen.
  const navigate = useCallback((path: string) => router.push(path as Href), []);
  usePushRouting(navigate);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        tabBarStyle: { backgroundColor: colors.tabBar, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
      }}>
      <Tabs.Screen name="index" options={{ title: 'The Wall', tabBarIcon: icon('reader-outline') }} />
      <Tabs.Screen
        name="refuge"
        options={{
          title: 'Refuge',
          tabBarAccessibilityLabel: 'Refuge: get Scripture and prayer now',
          tabBarButton: ({ onPress, accessibilityState }) => (
            <View style={styles.refugeWrap}>
              <Pressable
                onPress={onPress}
                accessibilityRole="button"
                accessibilityLabel="Refuge: get Scripture and prayer now"
                accessibilityState={accessibilityState}
                style={({ pressed }) => [styles.refuge, pressed && { opacity: 0.85 }]}>
                <Ionicons name="shield" size={28} color={colors.accentText} />
              </Pressable>
            </View>
          ),
        }}
      />
      <Tabs.Screen name="prayer-room" options={{ title: 'Prayer Room', tabBarIcon: icon('people-outline') }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('settings-outline') }} />
    </Tabs>
  );
}

const useStyles = makeStyles((colors) => ({
  refugeWrap: { flex: 1, alignItems: 'center' },
  refuge: {
    marginTop: -18,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: colors.tabBar,
  },
}));
