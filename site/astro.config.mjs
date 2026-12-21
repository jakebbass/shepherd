// @ts-check
import { defineConfig } from 'astro/config';

// Static site: `npm run build` writes plain HTML to dist/, which Cloudflare serves (wrangler.jsonc).
export default defineConfig({
  site: 'https://truthshepherd.com',
  build: { format: 'file' }, // /privacy -> privacy.html, so Cloudflare serves /privacy without a trailing slash
  vite: { server: { fs: { allow: ['..'] } } }, // the legal text is shared with the app (../src/lib/legal.ts)
});
