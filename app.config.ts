import type { ExpoConfig } from 'expo/config';

// Values that differ per developer or per environment come from .env
// (see .env.example). Only EXPO_PUBLIC_* values reach the app bundle, and
// those are all safe to ship: the Supabase publishable key and OAuth client
// ids are public by design. Never put a service-role key here.
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;

const config: ExpoConfig = {
  name: 'Shepherd',
  slug: 'shepherd',
  owner: 'jake_shepherd',
  version: '1.0',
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
    bundleIdentifier: 'com.truthshepherd.app',
    usesAppleSignIn: true,
    // Apple's age range, asked only where a law such as Texas SB 2420 applies (src/lib/age.ts).
    entitlements: { 'com.apple.developer.declared-age-range': true },
    supportsTablet: false,
    // Only standard HTTPS encryption, so App Store Connect doesn't ask about export compliance on every build.
    config: { usesNonExemptEncryption: false },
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
    'expo-apple-authentication',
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
      // expo.dev/accounts/jake_shepherd/projects/shepherd. Not secret. EAS builds and Expo push tokens need it.
      projectId: '0052ec36-42c8-441f-a662-14f39ecc928a',
    },
  },
};

export default config;
