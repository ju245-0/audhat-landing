import { defineConfig } from 'vite';

// DEV ONLY build of the seed command: `npm run server:seed-dev` -> dist-seed/cli.js. Separate from vite.server.config.js on purpose,
// so the seed script and its fixed local passwords can never end up in dist-server (the production server build).
export default defineConfig({
  publicDir: false,
  build: { ssr: true, outDir: 'dist-seed', emptyOutDir: true, target: 'node24', rollupOptions: { input: { cli: 'tools/seedDev/cli.js', rawDay: 'tools/seedDev/rawDay.js' }, output: { entryFileNames: '[name].js' } } },
});
