import { defineConfig } from 'vite';

// Cloudflare Workers build: `npm run worker:build` -> dist-worker/index.js (one self-contained module; node:* built-ins come from the nodejs_compat flag).
// Same reason as the server build: src/ code loads JSON config files, so it is bundled with vite. Everything else (hono, ajv helper) is bundled in, too.
export default defineConfig({
  publicDir: false,
  ssr: { target: 'webworker', noExternal: true },
  build: {
    ssr: 'worker/index.js',
    outDir: 'dist-worker',
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    rollupOptions: { external: [/^node:/], output: { entryFileNames: 'index.js', format: 'es' } },
  },
});
