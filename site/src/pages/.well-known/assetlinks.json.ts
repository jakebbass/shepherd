// Android App Links: tells Android the app signed with these keys may open truthshepherd.com links.
// The app side also needs an intent filter in app.config.ts; see SETUP.md step 10.
import type { APIRoute } from 'astro';
import { app } from '../../config';

export const GET: APIRoute = () => {
  const statements = app.androidSha256.length
    ? [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: app.bundleId,
            sha256_cert_fingerprints: app.androidSha256,
          },
        },
      ]
    : [];
  return new Response(JSON.stringify(statements, null, 2), {
    headers: { 'Content-Type': 'application/json' },
  });
};
