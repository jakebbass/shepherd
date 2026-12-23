import { StyleSheet, useColorScheme } from 'react-native';

// Shepherd design tokens. Calm, text-first (V1 spec section 4), in an earthy
// palette: sage and linen by day, deep dark sage at night. The app follows the
// phone's light or dark setting, and is light when the phone gives none.
const dark = {
  background: '#121812', // deep dark sage
  surface: '#212B1F', // dark sage
  surfaceRaised: '#2E3A2B', // lifted sage
  border: '#465443', // muted sage, so outlines and tracks show on cards
  cardBorder: 'transparent',
  tabBar: '#0E130E',
  text: '#F2EEE3', // linen
  textMuted: '#B9BFA8', // pale sage
  accent: '#E0B973', // wheat gold
  accentText: '#212B1F', // dark sage
  danger: '#F09A80',
};

export type Palette = { [K in keyof typeof dark]: string };

const light: Palette = {
  background: '#F7EFE2', // linen
  surface: '#FAF9F6', // paper
  surfaceRaised: '#D8CAB0', // sand
  border: '#A9B492', // light sage
  cardBorder: '#D8CAB0',
  tabBar: '#FAF9F6',
  text: '#351B04', // dark soil
  textMuted: '#5F6A4D', // sage, deepened from #788365 for readable text
  accent: '#5C6B45', // sage, deepened from #788365 so white button text reads
  accentText: '#FAF9F6',
  danger: '#B3261E',
};

export const palettes = { dark, light };

/** The palette for the phone's light or dark setting; light when it has none. */
export function useColors(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

type StyleInput = Parameters<typeof StyleSheet.create>[0];

/**
 * Builds a `useStyles()` hook from a style factory, so StyleSheets follow
 * the current palette. Each palette's sheet is built once and reused.
 */
export function makeStyles<S extends StyleInput>(factory: (colors: Palette) => S) {
  const cache = new Map<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const colors = useColors();
    let sheet = cache.get(colors);
    if (!sheet) {
      sheet = StyleSheet.create(factory(colors));
      cache.set(colors, sheet);
    }
    return sheet;
  };
}

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 20, pill: 999 } as const;

export const type = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 26 },
  small: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const, letterSpacing: 0.8 },
};
