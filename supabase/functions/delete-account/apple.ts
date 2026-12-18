// Sign in with Apple token revocation (App Store Review Guideline 5.1.1(v)):
// apps that offer Sign in with Apple must revoke the member's Apple tokens
// when they delete their account.
//
// The app asks Apple for a fresh authorization code just before deleting,
// and this exchanges it for a refresh token, then revokes that token.
// Secrets (Apple Developer > Keys, a key with "Sign in with Apple" enabled):
//   APPLE_TEAM_ID       10-character team id
//   APPLE_KEY_ID        the key's id
//   APPLE_PRIVATE_KEY   contents of the .p8 file (BEGIN/END lines included)
//   APPLE_CLIENT_ID     the app's bundle id (default com.chosebyjesus.shepherd)
import { importPKCS8, SignJWT } from 'npm:jose@5';

const APPLE = 'https://appleid.apple.com';

export type AppleRevokeResult = 'revoked' | 'not_configured' | 'failed';

export function appleConfigured(env: (k: string) => string | undefined = (k) => Deno.env.get(k)) {
  return Boolean(env('APPLE_TEAM_ID') && env('APPLE_KEY_ID') && env('APPLE_PRIVATE_KEY'));
}

/** The client secret Apple expects: an ES256 JWT signed with the .p8 key, valid 5 minutes. */
export async function appleClientSecret(env: (k: string) => string | undefined = (k) => Deno.env.get(k)) {
  const clientId = env('APPLE_CLIENT_ID') || 'com.chosebyjesus.shepherd';
  // Secrets pasted into a dashboard often lose their newlines; put them back.
  const pem = env('APPLE_PRIVATE_KEY')!.replace(/\\n/g, '\n').trim();
  const key = await importPKCS8(pem, 'ES256');
  const now = Math.floor(Date.now() / 1000);
  const secret = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: env('APPLE_KEY_ID')! })
    .setIssuer(env('APPLE_TEAM_ID')!)
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .setAudience(APPLE)
    .setSubject(clientId)
    .sign(key);
  return { clientId, secret };
}

export async function revokeAppleTokens(authorizationCode: string, fetcher: typeof fetch = fetch): Promise<AppleRevokeResult> {
  if (!appleConfigured()) return 'not_configured';
  try {
    const { clientId, secret } = await appleClientSecret();
    const form = (fields: Record<string, string>) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });

    const tokenRes = await fetcher(
      `${APPLE}/auth/token`,
      form({ client_id: clientId, client_secret: secret, code: authorizationCode, grant_type: 'authorization_code' }),
    );
    if (!tokenRes.ok) {
      console.warn('[delete-account] Apple token exchange', tokenRes.status, (await tokenRes.text()).slice(0, 200));
      return 'failed';
    }
    const tokens = (await tokenRes.json()) as { refresh_token?: string; access_token?: string };
    const token = tokens.refresh_token ?? tokens.access_token;
    if (!token) return 'failed';

    const revokeRes = await fetcher(
      `${APPLE}/auth/revoke`,
      form({
        client_id: clientId,
        client_secret: secret,
        token,
        token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token',
      }),
    );
    if (!revokeRes.ok) {
      console.warn('[delete-account] Apple revoke', revokeRes.status, (await revokeRes.text()).slice(0, 200));
      return 'failed';
    }
    return 'revoked';
  } catch (e) {
    console.warn('[delete-account] Apple revoke error', e instanceof Error ? e.message : e);
    return 'failed';
  }
}
