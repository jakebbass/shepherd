# Shepherd

A calm Christian prayer app: Refuge (Scripture + prayer for a burden, right now), anonymous intercessor
pings, and the Wall. React Native + Expo (TypeScript, expo-router), Supabase.

- **First time?** Read [SETUP.md](SETUP.md): the accounts, keys and dashboard settings only the owner can do.
- `site/`: the truthshepherd.com marketing site (Astro, Cloudflare). SETUP.md step 10.
- `supabase/`: database schema, migrations and tests ([supabase/README.md](supabase/README.md)).

## Run

```bash
npm install
cp .env.example .env.local   # then fill it in (SETUP.md)
npx expo start --dev-client  # needs a development build, see SETUP.md step 7
```

Checks: `npx tsc --noEmit` and `npx expo lint`.

## App structure

```
src/app/                 routes (expo-router)
  _layout.tsx            auth gate: sign-in -> onboarding -> tabs (Stack.Protected)
  sign-in.tsx            Apple, Google, email one-time code
  onboarding/            1 first name, 2 Terms + Guidelines, 3 health-data consent
  health-consent.tsx     the consent screen again, as a modal (Refuge tab, Settings)
  (tabs)/                The Wall, Refuge (center), Prayer Room, Settings
src/providers/session.tsx  session, profile, consent state
src/lib/                 supabase client, auth, push token, legal text
src/components/          shared UI
src/constants/theme.ts   earthy palettes, follows the phone, light by default (useColors, makeStyles), spacing, type
```

## Rules the app relies on (enforced in the database)

- A profile row is created by a trigger on sign-up. Members can only read and change their own row.
- Wall posting needs `guidelines_version` to match `app_settings.guidelines_version`; bumping it there
  sends every member back through the agreements step.
- Refuge may only collect anything after `has_health_consent()` is true. Members can withdraw in Settings.
  Bump `app_settings.health_consent_version` when the consent wording changes.
- Each device's Expo push token is saved to `push_tokens` after onboarding and removed on sign-out.
