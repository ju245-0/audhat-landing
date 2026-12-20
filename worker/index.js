// Cloudflare Workers entry point (module worker). Bindings: DB (D1), ASSETS (the built front end), secret AUDHAT_TOKEN_PEPPER, optional vars AUDHAT_ORIGIN / AUDHAT_HSTS. See docs/d1_port_log.md.
import { createWorkerApp } from './app.js';
import { createD1Adapter } from './d1Adapter.js';

let app; // one app per isolate
const appFor = (env) => (app ??= createWorkerApp({ db: createD1Adapter(env.DB), env, assets: env.ASSETS ?? null }));
export default {
  async fetch(request, env, ctx) { return appFor(env).fetch(request, env, ctx); },
  // Cron Trigger (wrangler.toml [triggers]): once a day removes ended sessions and old codes. No request data is involved.
  async scheduled(event, env, ctx) { ctx.waitUntil(appFor(env).purge().then((r) => console.log('purge', JSON.stringify(r)))); },
};
