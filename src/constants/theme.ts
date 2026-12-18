// Shepherd design tokens. Dark, calm, text-first (V1 spec section 4).
export const colors = {
  background: '#0F172A', // deep slate
  surface: '#1E293B',
  surfaceRaised: '#273449',
  border: '#334155',
  text: '#F8FAFC', // soft warm white
  textMuted: '#94A3B8',
  accent: '#D97706', // muted gold
  accentText: '#0F172A',
  danger: '#F87171',
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 20, pill: 999 } as const;

export const type = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 26 },
  small: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const, letterSpacing: 0.8 },
};
