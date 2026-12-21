// Universal Links: tells iOS which truthshepherd.com paths open in the app (config.ts appLinkPaths).
// The app side also needs `associatedDomains` in app.config.ts; see SETUP.md step 10.
import type { APIRoute } from 'astro';
import { app } from '../../config';

export const GET: APIRoute = () => {
  const details =
    app.appleTeamId && app.appLinkPaths.length
      ? [{ appIDs: [`${app.appleTeamId}.${app.bundleId}`], components: app.appLinkPaths.map((p) => ({ '/': p })) }]
      : [];
  return new Response(JSON.stringify({ applinks: { details } }, null, 2), {
    headers: { 'Content-Type': 'application/json' },
  });
};
