// Forbidden-word check: "구인" (the word for an element is "요소") and "IRB" must not appear in the project text.
// The ONLY exception is the exact Korean phrase "누구인가요" ("who is it?", used in story-question sentences of the stimulus banks and their
// generated clip lists), which contains the letters 구인 by accident. The exception lives in this checker only.
// Scans src, tools, tests, public (json / js / mjs / py / html / css / md) and the top-level CLAUDE.md. Usage: node tools/checkForbiddenWords.mjs [dir ...]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FORBIDDEN = [/구인/, /IRB/];
export const ALLOWED_PHRASES = ['누구인가요'];
const TEXT_FILE = /\.(js|mjs|json|py|html|css|md|txt)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

/** @returns {Array<{file, line, text, word}>} */
export function scanText(file, text) {
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    let clean = line;
    for (const phrase of ALLOWED_PHRASES) clean = clean.split(phrase).join('');
    for (const re of FORBIDDEN) if (re.test(clean)) found.push({ file, line: i + 1, text: line.trim().slice(0, 120), word: re.source });
  });
  return found;
}

function walk(path, out = []) {
  if (!existsSync(path)) return out;
  if (statSync(path).isFile()) { if (TEXT_FILE.test(path)) out.push(path); return out; }
  for (const name of readdirSync(path)) {
    if (SKIP_DIRS.has(name)) continue;
    walk(join(path, name), out);
  }
  return out;
}

export function scanDirs(dirs = ['src', 'tools', 'tests', 'public', 'CLAUDE.md']) {
  return dirs.flatMap((d) => walk(d)).filter((f) => !/[\\/]checkForbiddenWords\.mjs$/.test(f) && !/[\\/]forbiddenWords\.test\.js$/.test(f))
    .flatMap((f) => scanText(f, readFileSync(f, 'utf-8')));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = scanDirs(process.argv.length > 2 ? process.argv.slice(2) : undefined);
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.word}\n    ${f.text}`);
  console.log(found.length === 0 ? 'checkForbiddenWords: nothing found.' : `checkForbiddenWords: ${found.length} problem(s).`);
  process.exit(found.length === 0 ? 0 : 1);
}
