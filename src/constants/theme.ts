import { StyleSheet, useColorScheme } from 'react-native';

// Shepherd design tokens. Calm, text-first (V1 spec section 4), in an earthy
// palette: olive and brown at night, sage and linen by day. The app follows
// the phone's light or dark setting.
const dark = {
  background: '#1E3504', // deep olive
  surface: '#384E1D', // moss
  surfaceRaised: '#4E341D', // bark brown
  border: '#5E4428', // lifted bark, so outlines and tracks show on moss
  cardBorder: 'transparent',
  tabBar: '#223B05',
  text: '#F7EFE2', // linen
  textMuted: '#C9BC9C', // sand, dimmed
  accent: '#E0B973', // wheat gold
  accentText: '#351B04', // dark soil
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

/** The palette for the phone's current light or dark setting. */
export function useColors(): Palette {
  return useColorScheme() === 'light' ? light : dark;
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
