// DEV ONLY: starts the built server on the dev database (server/data/dev.sqlite) at http://localhost:3000/ . Needs `npm run build` and `npm run server:build` first.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

if (process.env.NODE_ENV === 'production') { console.error('NODE_ENV=production 에서는 쓰지 않아요.'); process.exit(1); }
const dbFile = resolve('server/data/dev.sqlite');
if (!existsSync(dbFile)) { console.error('개발용 데이터베이스가 없어요. 먼저: npm.cmd run server:seed-dev'); process.exit(1); }
if (!existsSync(resolve('dist-server/index.js')) || !existsSync(resolve('dist/index.html'))) { console.error('먼저 빌드하세요: npm.cmd run build 그리고 npm.cmd run server:build'); process.exit(1); }
process.env.AUDHAT_DEV = '1'; // dev mode: no Secure cookie (plain http://localhost), no pepper requirement
process.env.AUDHAT_DB_PATH = dbFile;
process.env.AUDHAT_STATIC_DIR = resolve('dist');
process.env.HOST = '127.0.0.1';
process.env.PORT ??= '3000';
console.log(`서버를 시작해요: http://localhost:${process.env.PORT}/   (멈추려면 Ctrl+C)`);
await import(pathToFileURL(resolve('dist-server/index.js')).href);
