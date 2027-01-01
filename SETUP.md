# Shepherd: setup only you can do

Everything below needs your accounts. Steps are in order; each one says where to click.
Nothing here needs code changes. Public IDs (Supabase URL, Google client IDs) are already in `.env`, which is committed. Secret keys only ever go in the dashboards.

## 0. Bundle ID: `com.truthshepherd.app` (decided 2026-12-21)

`app.config.ts` uses **`com.truthshepherd.app`** for iOS and Android (it was `com.chosebyjesus.shepherd`).
It can't change once the app exists in App Store Connect / Play Console. Anything you already set up with the
old ID needs the new one:

1. **Google Cloud** > APIs & Services > Credentials > your **iOS** OAuth client > set Bundle ID to
   `com.truthshepherd.app` > Save. (If it won't let you, make a new iOS client and send Claude its Client ID
   and iOS URL scheme for `.env`.) Do the same for an Android client if you have made one.
2. **Apple Developer** > Identifiers: if an App ID with the old bundle ID exists, make a new one for
   `com.truthshepherd.app` with **Sign in with Apple** ticked (step 4). The old one can be deleted.
3. **Supabase** > Authentication > Sign In / Providers > **Apple** > Client IDs: `com.truthshepherd.app`
   (step 4), if you had already entered the old one.
4. **Firebase, RevenueCat, App Store Connect, Play Console**: use the new ID when you create them (steps 6, 7d).
5. **Your Mac**: regenerate the native project, `npx expo prebuild -p ios --clean`. Development builds made
   before this change are a different app; install a new one.

## 1. Expo / EAS (free)

Done (Dec 31): the project is [jake_shepherd/shepherd](https://expo.dev/accounts/jake_shepherd/projects/shepherd) and its ID
is in `app.config.ts`. On a new computer, run `npm install`, then `npx eas-cli@latest login`.

## 2. Supabase keys (2 minutes)

Done (Dec 31): the project URL and **publishable** key are in `.env`, because EAS builds can't see `.env.local`.
**Never** use the `service_role` / secret key in the app.

## 3. Email one-time code (5 minutes)

1. Supabase > Authentication > Sign In / Providers > **Email**: make sure it is enabled.
2. **Custom SMTP first.** On the free plan the email templates stay locked until a custom sender is set
   (Authentication > SMTP Settings). Resend's free plan works: host `smtp.resend.com`, port `465`, username
   `resend`, password = a Resend API key, sender `onboarding@resend.dev` (that test sender only mails your own
   Resend account address; verify chosebyjesus.com in Resend before others can sign in). Done Dec 20.
3. Supabase > Authentication > Emails > Templates > **Magic Link**: replace the body so it shows the code, e.g.
   ```html
   <h2>Your Shepherd sign-in code</h2>
   <p>Enter this code in the app: <strong>{{ .Token }}</strong></p>
   <p>If you didn't ask for this, you can ignore this email.</p>
   ```
   Do the same for the **Confirm signup** template (first-time sign-ups get that one).
4. Before launch: send from an address at your own domain (verify it with the SMTP provider).

## 4. Sign in with Apple (needs the Apple Developer Program, $99/yr)

1. developer.apple.com > Certificates, Identifiers & Profiles > Identifiers > **+** > App IDs > App.
   Bundle ID: `com.truthshepherd.app` (step 0). Tick **Sign in with Apple**. Save.
   (EAS can also create this for you on the first `eas build`; still tick the capability.)
   Also tick **Declared Age Range** (the Texas age check, `src/lib/age.ts`). EAS doesn't turn this one on by itself,
   and the build fails without it. When you next run `eas build`, sign in with Apple so it makes a new profile.
2. Supabase > Authentication > Sign In / Providers > **Apple**: enable it, and put the bundle ID in
   **Client IDs**. Leave the secret key empty: native iOS sign-in doesn't need one.
3. Test Apple sign-in on a real iPhone with a TestFlight build (step 8).
4. **Account deletion key** (Apple requires apps to revoke Sign in with Apple when someone deletes their
   account). Certificates, Identifiers & Profiles > **Keys** > **+**, tick **Sign in with Apple**, configure
   it for your App ID, register, and download the `.p8` file (you can only download it once). Then in
   Supabase > Edge Functions > Secrets add:
   - `APPLE_TEAM_ID`: your 10-character Team ID (top right of the developer site)
   - `APPLE_KEY_ID`: the key's ID
   - `APPLE_PRIVATE_KEY`: the whole `.p8` file, including the BEGIN and END lines
   - `APPLE_CLIENT_ID`: only if your bundle ID isn't `com.truthshepherd.app`
   Until these are set, deleting an account still deletes everything; only the Apple disconnect is skipped.

## 5. Google sign-in (Google Cloud, free)

1. console.cloud.google.com > create a project "Shepherd".
2. APIs & Services > **OAuth consent screen**: External, app name Shepherd, support email, add the
   scopes `email`, `profile`, `openid`. Add yourself as a test user until you publish.
3. APIs & Services > Credentials > **Create credentials > OAuth client ID**, three times:
   - **Web application** (name "Supabase"). Copy its Client ID and Client secret.
   - **iOS**, bundle ID from step 0. Copy its Client ID and its **iOS URL scheme**
     (`com.googleusercontent.apps....`).
   - **Android**, package name from step 0, and the SHA-1 fingerprint of your signing key. Get it with
     `npx eas-cli@latest credentials` (Android > your build profile > Keystore). Add one Android client per
     fingerprint (development and production).
4. Done (Dec 18): the Web client ID, iOS client ID and iOS URL scheme are in `.env`. If you ever create new
   clients, update them there.
5. Supabase > Authentication > Sign In / Providers > **Google**: enable it.
   - **Client IDs**: the Web client ID **first**, then the iOS and Android client IDs, comma-separated.
     Paste this now (add the Android ID at the end once it exists):
     `847127743121-vk4tuvhqivk7l5prvei0p7f60bca2vcs.apps.googleusercontent.com,847127743121-ognt9f4udjggvsvu1os6gv48tai1379l.apps.googleusercontent.com`
   - **Client Secret**: the Web client's secret.
   - Turn **Skip nonce checks** ON (the free Google Sign-In library can't send a nonce on iOS).

## 6. Push notifications

- **iOS**: nothing to do by hand. On the first `eas build --platform ios`, say yes when EAS offers to
  create a push key (APNs).
- **Android**: Firebase console > create a project > add an Android app with the package name from step 0 >
  download `google-services.json`. Then expo.dev > your project > Credentials > Android > FCM V1 >
  upload a Firebase **service account key** (Firebase > Project settings > Service accounts > Generate new
  private key). Don't commit either file. Tell Claude when you have `google-services.json`, and it will
  wire it into `app.config.ts` through an EAS secret.

## 6b. Turn on prayer ping notifications (10 minutes, after the ping PR is merged)

1. Supabase dashboard > SQL Editor: paste and run `supabase/migrations/20261218050000_ping_push.sql`.
2. In the same editor, run once (where the function lives, plus a random shared secret, then shows the secret):
   ```sql
   select vault.create_secret('https://ozoifwyslrtyfucerfkv.supabase.co/functions/v1/send-push', 'push_function_url');
   select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_kick_secret');
   select decrypted_secret from vault.decrypted_secrets where name = 'push_kick_secret';
   ```
3. Supabase > Edge Functions > Secrets: add `PUSH_KICK_SECRET` with the value the last line showed. Don't paste it
   anywhere else.
4. Deploy the function from this folder: `npx supabase functions deploy send-push --no-verify-jwt --project-ref ozoifwyslrtyfucerfkv`
   (or ask Claude to deploy it for you). `--no-verify-jwt` is right here: the shared secret does the checking.
5. Optional: if you turn on "Enhanced push security" at expo.dev > Project > Credentials, add the access token
   as a function secret named `EXPO_ACCESS_TOKEN` (Supabase > Edge Functions > Secrets).
6. To test: two phones with TestFlight builds (step 8), both signed in. On phone B, Prayer Room > Available to Pray ON.
   On phone A, use Refuge and tap Ping Intercessors. Phone B should get "Prayer Request Received" within a few seconds.

## 7. Refuge: AI keys, the Edge Function and the Scripture library

Refuge uses one **OpenRouter** key for everything: voice transcription (`openai/gpt-4o-mini-transcribe`),
embeddings (`openai/text-embedding-3-small`) and the prayer (`anthropic/claude-haiku-5.5`).

1. **Key as a Supabase secret.** Supabase > Edge Functions > Secrets > add `OPENROUTER_API_KEY`.
   (A GitHub repo secret is only visible to GitHub Actions; the Edge Function can't read it.)
   Optional: in OpenRouter > Settings > Privacy, turn off providers that may train on inputs. The function
   already asks OpenRouter to skip them (`data_collection: deny`).
2. **Database.** Paste `supabase/migrations/20261218040000_refuge_limit_and_quota.sql` into the SQL editor and run it.
3. **Deploy the function.**
   ```bash
   npx supabase login
   npx supabase functions deploy refuge --no-verify-jwt --project-ref ozoifwyslrtyfucerfkv
   ```
   `--no-verify-jwt` is intentional: the function checks the member's sign-in itself (works with Supabase's
   new signing keys), then health-data consent and the 5-a-day limit, before it touches anything. The one
   call that needs no sign-in, `{"warm": true}`, only embeds library passages that lack an embedding.
4. **Scripture library.** Paste `supabase/migrations/20261218060000_refuge_scripture_library.sql` into the
   SQL editor (95 WEB passages, approved 2026-12-18). Embeddings come from the function itself: it fills in
   any active passage without one, on the first Refuge request or when sent `{"warm": true}`. To retire a
   passage: `update scripture_passages set is_active = false where reference = '...';`
5. **Switch the prayer model** for the side-by-side test: add the secret `REFUGE_PRAYER_MODEL`
   (for example `openai/gpt-6-luna`). Each saved request records the model in `prayer_requests.model`.

## 7b. The Wall: make yourself moderator (2 minutes, after the Wall PR is merged)

The `wall-post` function (pre-post check) is already deployed and uses the same `OPENROUTER_API_KEY`.

1. **Database.** Paste `supabase/migrations/20261218070000_wall_live.sql` into the SQL editor and run it.
   It adds moderator push reminders (new item, then 12 and 20 hours) and signs banned members out.
2. **Moderator role.** After you have signed in to the app once, run this in the SQL editor with the email
   you signed in with. Settings then shows **Moderation**, and you get the report pushes.
   ```sql
   update profiles set role = 'admin'
   where id = (select id from auth.users where email = 'YOUR SIGN-IN EMAIL');
   ```
3. If you ever redeploy it yourself: `npx supabase functions deploy wall-post --no-verify-jwt --project-ref ozoifwyslrtyfucerfkv`.
   Optional secret `WALL_CHECK_MODEL` switches the check model (default `anthropic/claude-haiku-5.5`).

## 7c. Account deletion and notification settings (2 minutes, after that PR is merged)

1. **Database.** Paste `supabase/migrations/20261218080000_notification_settings.sql` into the SQL editor and
   run it. It adds the two new notification switches and makes pushes respect them. Run it before installing
   a build with this PR, because the app reads the new columns.
2. The `delete-account` function is deployed for you. To redeploy it yourself:
   `npx supabase functions deploy delete-account --no-verify-jwt --project-ref ozoifwyslrtyfucerfkv`.
3. Add the Apple key secrets from step 4 once your Apple Developer account is approved.

## 7d. Membership with RevenueCat (1-month free trial, then $7.99/month or $39.99/year)

Names the code expects (use these exactly, or tell Claude what you used instead):

| Thing | Identifier |
|---|---|
| RevenueCat entitlement | `member` |
| RevenueCat offering | `default` (marked Current), with the **Monthly** and **Annual** package types |
| Monthly product (App Store) | `shepherd_montly` (spelled this way in App Store Connect; Apple never lets an ID change, and the app doesn't use it) |
| Monthly product (Google Play) | `shepherd_monthly` |
| Yearly product (App Store and Google Play) | `shepherd_annual` |

The free month is the store's **introductory offer** (free trial) on both products, so Apple and Google allow
one free month per Apple ID / Google account. Reading the Wall and praying for others in the Prayer Room stay
free (decided 2026-12-18); Refuge, asking for prayer and posting on the Wall need a membership.
Nobody is asked to pay until you turn on `enforce_subscription` (step 10), so the founding cohort stays free.
New members see the membership offer as the last step of sign-up either way, and can tap "Not now".

**Now (no Apple account needed):**

1. RevenueCat > your project > **Product catalog > Entitlements > + New**: identifier `member`, description
   "Shepherd Membership".
2. **Product catalog > Offerings > + New**: identifier `default`, description "Standard". Add two packages:
   type **Monthly** and type **Annual**. Leave them without products for now. Make sure `default` is marked
   **Current**.
3. **API keys > + New secret API key**, name "Supabase". If it asks for a version, pick **V1**. Copy the
   `sk_...` key. In Supabase > **Edge Functions > Secrets**, add `REVENUECAT_SECRET_API_KEY` with that value.
   Don't paste this key into chat.
4. Make up a long random password (a password manager works). In Supabase > **Edge Functions > Secrets**, add
   `REVENUECAT_WEBHOOK_AUTH` with it.
5. RevenueCat > **Integrations > Webhooks > + Add new configuration**:
   - Name: Supabase
   - Webhook URL: `https://ozoifwyslrtyfucerfkv.supabase.co/functions/v1/revenuecat-webhook`
   - Authorization header value: the same password from step 4
   - Environment: both production and sandbox; events: all events, all apps.
6. **Database** (after this PR is merged): paste `supabase/migrations/20261218090000_membership.sql` into the
   SQL editor and run it, then deploy the function:
   `npx supabase functions deploy revenuecat-webhook --no-verify-jwt --project-ref ozoifwyslrtyfucerfkv`,
   and redeploy `refuge` and `wall-post` the same way they were deployed (they now check membership first).
   Run the SQL before redeploying those two: they call `has_membership()`, which the SQL adds. Then RevenueCat's webhook page > **Send test event** should show a 200.

**When your Apple Developer account is approved:**

7. App Store Connect > **Business**: accept the **Paid Apps** agreement and fill in banking and tax. Apple
   won't sell subscriptions without it.
8. App Store Connect > your app > **Subscriptions**: create a group "Shepherd Membership" with two
   auto-renewable subscriptions:
   - `shepherd_montly` (sic), 1 month, $7.99
   - `shepherd_annual`, 1 year, $39.99
   On each, add an **Introductory Offer**: Free, 1 month, all countries, new subscribers. Add a display name,
   description and the review screenshot Apple asks for.
9. RevenueCat > **Apps & providers > + New > App Store**: bundle ID `com.truthshepherd.app`. Upload the **In-App Purchase key** (.p8) from App Store Connect > Users and Access >
   Integrations > In-App Purchase, with its Key ID and Issuer ID. Then:
   - Copy RevenueCat's **Apple Server Notification URL** into App Store Connect > your app > App Information >
     App Store Server Notifications (Version 2), for both production and sandbox.
   - **Product catalog > Products > Import** both products, attach both to the `member` entitlement, and put
     `shepherd_montly` in the Monthly package and `shepherd_annual` in the Annual package.
   - Send Claude the app's **public SDK key** (`appl_...`, under API keys). It's public; it goes in `.env`.
10. Once the public key is in `.env`, make a new TestFlight build (step 8) and test with a **Sandbox Apple Account**
    (App Store Connect > Users and Access > Sandbox). To make membership required for everyone, run
    `update app_settings set enforce_subscription = true;`. Accounts made before the membership migration keep
    their app-side free month until it ends.

**Android (when you open a Google Play Console account, $25 once):** create the same two subscriptions in
Play Console (base plans: monthly auto-renewing $7.99, yearly auto-renewing $39.99, each with a 1-month free-trial
offer for new customers), connect Play to RevenueCat with a service account and real-time developer
notifications (RevenueCat's Google Play setup page walks through it), attach the products like step 9, and
send Claude the `goog_...` public key.

## 8. Run it on your phone (TestFlight)

Apple sign-in, push and test purchases all work in a TestFlight build. Create the app in App Store Connect first,
so you choose its name. Then, from this folder:

```bash
npx eas-cli@latest build --platform ios --profile production --auto-submit
```

Sign in with your Apple ID when asked, and say yes to letting EAS make the distribution certificate, provisioning
profile, push key and App Store Connect API key. When Apple finishes processing it, App Store Connect > your app >
**TestFlight** > Internal Testing: add yourself, then install it from the TestFlight app. Purchases there are free
test purchases. For quick code changes, run it from Xcode instead (8b).

## 8b. Run it in the iOS Simulator on a Mac (no Apple developer account needed)

Email-code sign-in and every screen work. Apple/Google sign-in, purchases and push don't in the Simulator.

1. Install **Xcode** from the App Store, open it once, accept the license and install the iOS platform.
   Then: `sudo xcode-select -s /Applications/Xcode.app`. Install CocoaPods with `brew install cocoapods`
   (the `gem` install Expo offers often fails).
2. `git clone https://github.com/jakebbass/shepherd.git`, `cd shepherd`, `npm install`.
3. Generate the native project: `npx expo prebuild -p ios` (re-run with `--clean` after a native package changes).
4. Start the JavaScript server and leave it running: `npx expo start --dev-client`.
5. In Xcode, **File > Open** `ios/Shepherd.xcworkspace` (not the `shepherd` folder or the `.xcodeproj`),
   pick the **Shepherd** scheme and an iPhone **Simulator** at the top, and press **Run**. The first build
   takes about 10 minutes. No signing is needed for the Simulator.

Known problems (Dec 20, latest Xcode + Expo SDK 58):
- `npx expo run:ios` can misread Xcode's device list, treat the Simulator as a real phone and stop with
  "No code signing certificates are available". Use step 5 instead, or build from Terminal:
  ```bash
  xcrun simctl list devices available        # pick a name, e.g. "iPhone 17 Pro"
  xcodebuild -workspace ios/Shepherd.xcworkspace -scheme Shepherd -configuration Debug \
    -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -derivedDataPath ios/build
  xcrun simctl boot "iPhone 17 Pro"; open -a Simulator
  xcrun simctl install booted ios/build/Build/Products/Debug-iphonesimulator/Shepherd.app
  xcrun simctl launch booted com.truthshepherd.app
  ```
- If the Simulator window doesn't appear: Xcode > **Open Developer Tool > Simulator**.
- `react-native-purchases` is pinned to 11.1.x on purpose: 12.x installs on iOS only through Swift Package
  Manager, so `pod install` fails with "could not find compatible versions for pod PurchasesHybridCommon".

## 9. Before launch (not needed to test)

- **Legal pages.** The Terms, Privacy Policy, Consumer Health Data Privacy Policy and Community Guidelines are written in
  `site/src/pages/` and published, effective January 1, 2027. The legal name, state, county and effective date come from
  `owner` in `site/src/config.ts`. Change the effective date there whenever the wording changes.
- OpenRouter > Settings > Privacy: keep input and output logging, and use of your data for product improvement, **off**.
  The Privacy Policy depends on it.
- Supabase > Authentication > URL Configuration: nothing needed for native sign-in today.

## 9a. The Texas age check

Where Apple says an age law covers the person (Texas SB 2420), the app asks Apple for their age range before sign-in
and stops under-13s. Everyone else sees nothing. The age range stays on the phone. To test it, use a sandbox Apple
account and Apple's "Testing age assurance in sandbox" guide on iOS 26.4 or later. Not built: asking again after a
significant change to the app, its age rating or these policies. Decide on that before publishing such a change.
Android needs its own version (Play Age Signals) before a Google Play launch.

## 9b. The App Review sign-in

Store reviewers can't receive our email codes, so `appreview@truthshepherd.com` signs in with a password.

1. Supabase > Authentication > Users > **Add user > Create new user**: that email, a long random password from your
   password manager, and tick **Auto Confirm User**.
2. In App Store Connect > your version > App Review Information, tick **Sign-in required** and enter both. Enter them
   only there and in Play Console, never in chat or in this repository.
3. Sign in with it once on your phone and finish the welcome steps, to check it works.
4. If a reviewer deletes the account while testing deletion, repeat step 1.

## 9c. Refuge permissions, version 3

Refuge asks for two separate permissions: to collect health data, and to share it with the AI services. After the build
with both screens is on testers' phones, run `supabase/migrations/20270101000000_health_sharing_consent.sql` in the SQL
editor. Skip `20261231000000_health_consent_v2.sql`; this one replaces it. Everyone is then asked again. Older builds
can't turn Refuge on after this until they are updated.

## 10. The website, truthshepherd.com (Cloudflare, free)

The site lives in `site/` (Astro, plain static HTML). Pages: home, `/download`, `/support`, `/privacy`,
`/consumer-health-data`, `/terms`, `/community-guidelines`, `/delete-account`. Settings that change as you
approach launch are all in `site/src/config.ts`.

1. **Deploy.** Cloudflare dashboard > **Workers & Pages** > Create > **Import a repository** > `jakebbass/shepherd`.
   - Root directory / path: `site`
   - Build command: `npm install && npm run build`
   - Deploy command: `npx wrangler deploy` (reads `site/wrangler.jsonc`)
   - Build variables: `PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the same publishable key as the app (step 2).
   Every push to `main` then redeploys, and pull requests get a preview link.
2. **Domain.** The Worker > Settings > **Domains & Routes** > Add > Custom domain > `truthshepherd.com`, then
   again for `www.truthshepherd.com`. Cloudflare makes the DNS records and HTTPS certificate itself.
3. **Waitlist.** Paste `supabase/migrations/20261221000000_waitlist.sql` into the Supabase SQL editor and run it.
   Sign-ups then appear in Table Editor > `waitlist`. Until the key from step 1 is set, the form is switched off
   and shows the support email instead.
4. **Support email.** Cloudflare > truthshepherd.com > **Email** > Email Routing > enable, then add a route
   `support@truthshepherd.com` → your own inbox (confirm the email it sends). The site and the app both show this
   address. Done Dec 21 (forwards to Jake's Gmail). Redeploy the `delete-account` function after changing its
   wording.
5. **Sending email from the domain.** In Resend, add and verify `truthshepherd.com` (it gives DNS records to add
   in Cloudflare > DNS), then change Supabase > Authentication > SMTP Settings > sender to something like
   `no-reply@truthshepherd.com` (step 3).
6. **When the app is in the stores**, fill in `site/src/config.ts` and push:
   - `appStoreId`: App Store Connect > your app > App Information > **Apple ID** (digits). Turns on the App Store
     button, the `/download` redirect for iPhones and Safari's Smart App Banner.
   - `playStoreLive: true` once the Play listing is public.
   The waitlist is replaced by the store buttons automatically.
7. **Links that open the app (optional, later).** `appleTeamId`, `androidSha256` and `appLinkPaths` in
   `site/src/config.ts` fill in `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.
   The app also needs `associatedDomains: ['applinks:truthshepherd.com']` (iOS) and an Android intent filter in
   `app.config.ts`, plus a new build: ask Claude when there's a link worth opening in the app (a shared Wall post,
   say).

Run it locally: `cd site && npm install && npm run dev`, then open http://localhost:4321.

## 11. Waitlist emails

The four emails (welcome, story, what's inside, launch) are built by `node emails/build.mjs` into `emails/dist/`.
Edit the words in `emails/build.mjs`, never in `dist`. They load the crook from `truthshepherd.com/email/crook.png`
(`site/public/email/`), so the site has to be deployed before one is sent. They go out from
`disciple@truthshepherd.com` with replies to `support@truthshepherd.com`; Cloudflare forwards both to Jake.
Before the launch email is sent, fill in the two store links and the price line.

Nothing sends yet. To turn the sequence on, in this order:

1. Resend: the templates and the automation on the `waitlist.joined` event (day 0, 3 and 8), tested and enabled.
2. Supabase SQL editor: run `supabase/migrations/20261223010000_waitlist_emails.sql`, then store a Resend API key with
   `select vault.create_secret('re_...', 'resend_events_key');` (paste the key there, never in chat).
3. The site: the sign-up form says it sends a few emails and passes `p_source: 'site-emails'`. Only those sign-ups get
   the sequence; people who joined when the form promised one email get only the launch email.

**Where sign-ups come from.** Run `supabase/migrations/20261227200000_waitlist_channel.sql` (before or right after the
site deploys). Share tagged links: `truthshepherd.com/?from=instagram`, `?from=facebook`, `?from=tiktok`,
`?from=grace-church`. To see the results:

```sql
select coalesce(channel, 'unknown') as channel, count(*), count(*) filter (where wants_to_pray) as will_pray
  from public.waitlist group by 1 order by 2 desc;
```

Regular updates may only go to people with `updates_ok = true`; earlier sign-ups were told they would hear nothing more
until launch. Visits are counted in Cloudflare > Web Analytics.

## 12. Sign-up alerts

An email to you when someone joins the waitlist or makes an app account, with the running total in the subject.
Run `supabase/migrations/20261223020000_signup_alerts.sql`, then store the address to alert:
`select vault.create_secret('you@example.com', 'signup_alert_to');`. It uses the same Resend key as step 11.

- Change the address: `select vault.update_secret(id, 'new@example.com') from vault.secrets where name = 'signup_alert_to';`
- Turn alerts off: `select cron.unschedule('signup-alerts');`
- On a paid Resend plan, raise the limits (10 alerts, 80 emails a day) in `private.send_signup_alert()`.

## 13. Renewal reminder emails

About 7 days before a free month ends or a membership renews, the member gets an email with the date and how to cancel.
Run `supabase/migrations/20270101010000_renewal_reminders.sql`. It uses the same Resend key as step 11.

- **Sign in with Apple addresses.** Members who chose Hide My Email only get our emails if Apple knows the sender.
  developer.apple.com > Certificates, Identifiers & Profiles > **Services** > **Sign in with Apple for Email
  Communication** > Configure > **+**: add the domain `truthshepherd.com` and the address `disciple@truthshepherd.com`.
- Monthly members get one every month. Canceled members get none.
- Turn them off: `select cron.unschedule('renewal-reminders');`
- On a paid Resend plan, raise the limit (50 a day) in `private.send_renewal_reminders()`.
