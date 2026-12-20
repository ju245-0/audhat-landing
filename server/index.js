// Entry point: node dist-server/index.js (built with `npm run server:build`). Secrets and paths come from environment variables only.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openDb } from './db.js';
import { buildApp } from './app.js';
import { startupProblem } from './config.js';

const problem = startupProblem(process.env);
if (problem) { console.error(problem); process.exit(1); }

const dbPath = resolve(process.env.AUDHAT_DB_PATH ?? 'server/data/audhat.sqlite');
mkdirSync(dirname(dbPath), { recursive: true });
const { app } = buildApp({ db: openDb(dbPath), staticDir: resolve(process.env.AUDHAT_STATIC_DIR ?? 'dist'), logger: { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.cookie'] } });
const port = Number(process.env.PORT ?? 3000);
app.listen({ port, host: process.env.HOST ?? '127.0.0.1' }).catch((e) => { app.log.error(e); process.exit(1); });
