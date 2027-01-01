// Everything about the site that changes as the app moves toward launch lives here.
// Fill in a value and redeploy; empty values hide what depends on them.

export const site = {
  name: 'Shepherd',
  domain: 'truthshepherd.com',
  url: 'https://truthshepherd.com',
  tagline: 'Scripture and prayer for the burden you carry, right now.',
  // Cloudflare Email Routing forwards this to your inbox (SETUP.md step 10, item 4).
  supportEmail: 'support@truthshepherd.com',
};

// Who runs Shepherd, for the legal pages. Until all four are filled in, those pages keep their "Draft" banner
// and stay out of search results. Filling them in publishes the pages.
const owner = {
  name: 'Jacob Bass', // the legal name behind the app: yours, or your company's. Use the same one as your Apple account.
  state: 'Texas', // for example 'Texas'
  county: 'Fayette County', // where court cases would be heard, for example 'Travis County'
  effective: 'January 1, 2027', // for example 'January 5, 2027'
};
export const legal = {
  name: owner.name || '[legal name]',
  state: owner.state || '[state]',
  county: owner.county || '[county]',
  effective: owner.effective || '[date]',
  draft: Object.values(owner).some((v) => !v),
};

// The invitation above the waitlist form. Set to 0 once that many have joined to pray, and it disappears.
export const foundingPrayers = 100;

export const app = {
  bundleId: 'com.truthshepherd.app', // same as app.config.ts (iOS bundleIdentifier and Android package)

  // App Store: the numeric id from App Store Connect > your app > App Information > Apple ID.
  // Setting it turns on the App Store button and Safari's Smart App Banner.
  appStoreId: '',
  // Google Play: turns on the Google Play button once the listing is public.
  playStoreLive: false,

  // Apple Developer > Membership: your 10-character Team ID. Needed for Universal Links.
  appleTeamId: '',
  // SHA-256 fingerprints of the Android signing keys (`npx eas-cli@latest credentials`, and Play Console >
  // Setup > App signing for the key Google signs with). Needed for Android App Links.
  androidSha256: [] as string[],
  // Paths a truthshepherd.com link opens in the app instead of the browser. Kept empty until the app has
  // a link to share; marketing pages stay on the web.
  appLinkPaths: [] as string[],
};

export const appStoreUrl = app.appStoreId ? `https://apps.apple.com/app/id${app.appStoreId}` : '';
export const playStoreUrl = app.playStoreLive
  ? `https://play.google.com/store/apps/details?id=${app.bundleId}`
  : '';
export const launched = Boolean(appStoreUrl || playStoreUrl);

export const supabase = {
  url: import.meta.env.PUBLIC_SUPABASE_URL ?? 'https://ozoifwyslrtyfucerfkv.supabase.co',
  publishableKey: import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
};
