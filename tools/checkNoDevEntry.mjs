// Production safety scan: the developer entry (src/dev/devEntry.js) must NOT be in the production bundle.
// It fails (exit code 1) when a built file contains the developer-entry marker, its launcher / banner texts or its CSS classes.
// Usage: node tools/checkNoDevEntry.mjs [dir ...]   (default: dist; run `npm run build` first)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FORBIDDEN = Object.freeze(['audhat-dev-entry-v1', '개발자 버전 - 서버와 무관', '개발자 메뉴', 'dev-launcher', 'dev-banner', 'DEV_SERVER_CONNECT']);
// other dev-only markers (src/main.js): must not be in a production build either
export const ALSO_FORBIDDEN = Object.freeze(['legacy-start']);
const TEXT = /\.(js|mjs|css|html|json|map)$/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p); else if (TEXT.test(name)) yield p;
  }
}
/** [{ file, found }] for text content (one file or an in-memory chunk). */
export const scanText = (file, text) => [...FORBIDDEN, ...ALSO_FORBIDDEN].filter((f) => text.includes(f)).map((found) => ({ file, found }));
export function scanDirs(dirs = ['dist']) {
  const out = [];
  for (const d of dirs) { if (!existsSync(d)) throw new Error(`${d} does not exist: run "npm run build" first`); for (const f of files(d)) out.push(...scanText(f, readFileSync(f, 'utf8'))); }
  return out;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let found;
  try { found = scanDirs(process.argv.length > 2 ? process.argv.slice(2) : ['dist']); } catch (e) { console.error(`checkNoDevEntry: ${e.message}`); process.exit(1); }
  if (found.length) { for (const x of found) console.error(`checkNoDevEntry: ${x.file}: contains "${x.found}"`); process.exit(1); }
  console.log('checkNoDevEntry: nothing found.');
}
