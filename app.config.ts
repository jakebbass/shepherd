import type { ExpoConfig } from 'expo/config';
import { withEntitlementsPlist, type ConfigPlugin } from 'expo/config-plugins';

// Values that differ per developer or per environment come from .env
// (see .env.example). Only EXPO_PUBLIC_* values reach the app bundle, and
// those are all safe to ship: the Supabase publishable key and OAuth client
// ids are public by design. Never put a service-role key here.
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;

// Set only in .env.local, to run on a real iPhone with a free Apple account
// (SETUP.md 8c). Apple doesn't let a free "Personal Team" sign apps that use
// Sign in with Apple or push, so both are left out. The separate bundle ID
// keeps the real one unclaimed for the paid developer account.
const personalTeamId = process.env.IOS_PERSONAL_TEAM_ID;

// Expo applies expo-apple-authentication's plugin even when it isn't listed, so remove what it adds.
const withoutAppleSignIn: ConfigPlugin = (c) =>
  withEntitlementsPlist(c, (mod) => {
    delete mod.modResults['com.apple.developer.applesignin'];
    return mod;
  });

const config: ExpoConfig = {
  name: 'Shepherd',
  slug: 'shepherd',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'shepherd',
  // Follows the phone's light or dark setting; light when it has none
  // (palettes in src/constants/theme.ts).
  userInterfaceStyle: 'automatic',
  backgroundColor: '#F7EFE2',
  platforms: ['ios', 'android'],
  ios: {
    // Matches the truthshepherd.com domain (decided 2026-12-21). It cannot change once the app is in App Store Connect.
    bundleIdentifier: personalTeamId ? 'com.truthshepherd.app.dev' : 'com.truthshepherd.app',
    ...(personalTeamId ? { appleTeamId: personalTeamId } : {}),
    usesAppleSignIn: !personalTeamId,
    supportsTablet: false,
    // Follows the Home Screen's appearance setting.
    icon: {
      light: './assets/images/icon.png',
      dark: './assets/images/icon-dark.png',
      tinted: './assets/images/icon-tinted.png',
    },
  },
  android: {
    package: 'com.truthshepherd.app',
    adaptiveIcon: {
      backgroundColor: '#F8F5E8',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    personalTeamId ? withoutAppleSignIn : 'expo-apple-authentication',
    [
      'expo-audio',
      {
        microphonePermission: 'Shepherd uses the microphone only when you record a burden in Refuge.',
      },
    ],
    [
      'expo-notifications',
      {
        color: '#5C6B45',
        enableRemoteNotifications: !personalTeamId,
      },
    ],
    // Google needs the reversed iOS client id as a URL scheme. Until it is
    // set, the plugin is left out so `expo start` still works.
    ...(googleIosUrlScheme
      ? ([['@react-native-google-signin/google-signin', { iosUrlScheme: googleIosUrlScheme }]] as const)
      : []),
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F7EFE2',
        image: './assets/images/splash-icon.png',
        imageWidth: 180,
        // Linen crook on deep dark sage when the phone is in dark mode.
        dark: {
          backgroundColor: '#121812',
          image: './assets/images/splash-icon-dark.png',
        },
      },
    ],
  ] as ExpoConfig['plugins'],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    eas: {
      // Filled in by `npx eas-cli@latest init`. Needed for Expo push tokens.
      projectId: process.env.EAS_PROJECT_ID,
    },
  },
};

export default config;
