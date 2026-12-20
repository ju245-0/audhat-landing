// Static scan for the "Illegal invocation" bug: a browser function stored (in a variable, object field, default parameter) WITHOUT being
// bound or wrapped, and called later with another `this`. Examples it reports:
//     timers = { set: setTimeout, clear: clearTimeout }       <- timers.set(...) throws in browsers
//     const now = performance.now;                             <- now() throws
//     { fetch: fetchFn = globalThis.fetch }                    <- fine only when it is called bare, so it is reported to be safe (bind it)
// Safe forms are not reported: a call `performance.now()`, `.bind(...)`, `typeof X`, `X ?` checks, arrow wrappers `() => setTimeout(...)`.
// Usage:  node tools/checkBrowserBindings.mjs [dir ...]      (default: src)      exit code 1 when something is found
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TIMER_GLOBALS = 'setTimeout|clearTimeout|setInterval|clearInterval|requestAnimationFrame|cancelAnimationFrame|queueMicrotask|fetch';
const OWNERS = 'performance|document|window|globalThis|navigator|crypto|URL|console|localStorage|indexedDB';
const METHODS = 'now|addEventListener|removeEventListener|createElement|querySelector|querySelectorAll|getElementById|fetch|setTimeout|clearTimeout|setInterval|clearInterval|requestAnimationFrame|cancelAnimationFrame|getRandomValues|randomUUID|createObjectURL|revokeObjectURL|dispatchEvent|open';
const AUDIO = 'decodeAudioData|createBufferSource|createGain|createOscillator|getOutputTimestamp|resume|suspend';
// "not followed by a call, a bind, a property read or a check"
const NOT_CALLED = String.raw`(?!\s*(?:\??\.?\(|\.bind\b|\.call\b|\.apply\b|\?\?|\?[^.?]|&&|\|\||===|!==|==|!=|\.length))`;

const RULES = [
  { name: 'browser global function stored in a value position (object field / assignment / default parameter / argument)',
    re: new RegExp(String.raw`(?:[:=,(]|\?\?|\|\|)\s*(?:(?:globalThis|window|self)\.)?\b(${TIMER_GLOBALS})\b${NOT_CALLED}\s*(?=[,};)\n]|$)`) },
  { name: 'method of a browser object used without calling it',
    re: new RegExp(String.raw`\b(${OWNERS})\??\.(${METHODS})\b${NOT_CALLED}\s*(?=[,};)\n]|$)`) },
  { name: 'AudioContext method used without calling it',
    re: new RegExp(String.raw`\.(${AUDIO})\b${NOT_CALLED}\s*(?=[,};)\n]|$)`) },
];

const stripNoise = (line) => line
  .replace(/\/\/.*$/, '')                      // line comment
  .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''") // string contents
  .replace(/\btypeof\s+[\w.]+/g, 'typeof_');

/** @returns {Array<{file, line, text, rule}>} */
export function scanSource(file, text) {
  const found = [];
  const lines = text.split(/\r?\n/);
  let inBlock = false;
  lines.forEach((raw, i) => {
    let line = raw;
    if (inBlock) { if (line.includes('*/')) { inBlock = false; line = line.slice(line.indexOf('*/') + 2); } else return; }
    if (line.includes('/*') && !line.includes('*/')) { inBlock = true; line = line.slice(0, line.indexOf('/*')); }
    line = line.replace(/\/\*.*?\*\//g, '');
    const clean = stripNoise(line);
    if (/^\s*(?:\*|import\b)/.test(clean) || /\bimport\s*\(/.test(clean)) return;
    for (const rule of RULES) if (rule.re.test(clean)) found.push({ file, line: i + 1, text: raw.trim(), rule: rule.name });
  });
  return found;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

export function scanDirs(dirs = ['src']) {
  return dirs.flatMap((d) => walk(d)).flatMap((f) => scanSource(f, readFileSync(f, 'utf-8')));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = scanDirs(process.argv.length > 2 ? process.argv.slice(2) : ['src']);
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.rule}\n    ${f.text}`);
  console.log(found.length === 0 ? 'checkBrowserBindings: nothing risky found.' : `checkBrowserBindings: ${found.length} risky place(s).`);
  process.exit(found.length === 0 ? 0 : 1);
}
