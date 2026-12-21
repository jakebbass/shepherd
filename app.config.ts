import type { ExpoConfig } from 'expo/config';

// Values that differ per developer or per environment come from .env
// (see .env.example). Only EXPO_PUBLIC_* values reach the app bundle, and
// those are all safe to ship: the Supabase publishable key and OAuth client
// ids are public by design. Never put a service-role key here.
const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;

const config: ExpoConfig = {
  name: 'Shepherd',
  slug: 'shepherd',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'shepherd',
  // Light mode whatever the phone's setting (palettes in src/constants/theme.ts).
  userInterfaceStyle: 'light',
  backgroundColor: '#F7EFE2',
  platforms: ['ios', 'android'],
  ios: {
    // GUESS: bundle id, based on the support email domain. Decide before the first EAS build; it cannot change once the app is in App Store Connect.
    bundleIdentifier: 'com.chosebyjesus.shepherd',
    usesAppleSignIn: true,
    supportsTablet: false,
    icon: './assets/expo.icon',
  },
  android: {
    package: 'com.chosebyjesus.shepherd',
    adaptiveIcon: {
      backgroundColor: '#1E3504',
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
        // Stays olive: the splash icon is white and would vanish on linen.
        backgroundColor: '#1E3504',
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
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
