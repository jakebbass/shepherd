import { assertEquals } from 'jsr:@std/assert@1';
import { decodeJwt, decodeProtectedHeader, exportPKCS8, generateKeyPair } from 'npm:jose@5';

import { appleClientSecret, appleConfigured, revokeAppleTokens } from './apple.ts';

const { privateKey } = await generateKeyPair('ES256', { extractable: true });
const pem = await exportPKCS8(privateKey);
const env: Record<string, string> = { APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567', APPLE_PRIVATE_KEY: pem };
const get = (k: string) => env[k];

Deno.test('client secret is the JWT Apple expects', async () => {
  const { clientId, secret } = await appleClientSecret(get);
  assertEquals(clientId, 'com.chosebyjesus.shepherd');
  assertEquals(decodeProtectedHeader(secret), { alg: 'ES256', kid: 'KEY1234567' });
  const claims = decodeJwt(secret);
  assertEquals([claims.iss, claims.sub, claims.aud], ['TEAM123456', 'com.chosebyjesus.shepherd', 'https://appleid.apple.com']);
  assertEquals((claims.exp ?? 0) - (claims.iat ?? 0), 300);
});

Deno.test('a key pasted with literal \\n still works', async () => {
  const flat = { ...env, APPLE_PRIVATE_KEY: pem.replace(/\n/g, '\\n') };
  await appleClientSecret((k) => flat[k as keyof typeof flat]);
});

Deno.test('not configured without the three secrets', () => {
  assertEquals(appleConfigured(() => undefined), false);
  assertEquals(appleConfigured(get), true);
});

Deno.test('exchanges the code, then revokes the refresh token', async () => {
  for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
  const calls: { url: string; body: URLSearchParams }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body as URLSearchParams });
    if (url.endsWith('/auth/token')) return Response.json({ refresh_token: 'r-token', access_token: 'a-token' });
    return new Response('', { status: 200 });
  }) as typeof fetch;
  assertEquals(await revokeAppleTokens('the-code', fake), 'revoked');
  assertEquals(calls.map((c) => c.url), ['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
  assertEquals(calls[0].body.get('code'), 'the-code');
  assertEquals(calls[1].body.get('token'), 'r-token');
  assertEquals(calls[1].body.get('token_type_hint'), 'refresh_token');

  const failing = (async () => new Response('invalid_grant', { status: 400 })) as unknown as typeof fetch;
  assertEquals(await revokeAppleTokens('bad', failing), 'failed');
});
