// Static report (step 8; changes nothing): files of src/ that nothing imports, exports that nothing else uses, and function names defined in
// more than one src file. A "used" name only has to appear as a word in another file of src/ or in tests/ or tools/ (a cheap, generous test:
// the report can miss dead code but does not flag live code). Usage: node tools/findUnused.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, normalize, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const walk = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(js|mjs)$/.test(name)) out.push(p);
  }
  return out;
};
const slash = (p) => p.replace(/\\/g, '/');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

export function analyze({ src = 'src', others = ['tests', 'tools'], entries = ['index.html'] } = {}) {
  const srcFiles = walk(src);
  const texts = new Map(srcFiles.map((f) => [f, strip(readFileSync(f, 'utf-8'))]));
  const otherTexts = others.flatMap((d) => walk(d)).map((f) => [f, strip(readFileSync(f, 'utf-8'))]);
  const entryText = entries.map((e) => readFileSync(e, 'utf-8')).join('\n');
  const importRe = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  const importedBy = new Map(srcFiles.map((f) => [slash(f), new Set()]));
  const resolve = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    return slash(normalize(join(dirname(from), spec)));
  };
  for (const [file, text] of [...texts, ...otherTexts]) {
    for (const m of text.matchAll(importRe)) {
      const target = resolve(file, m[1] ?? m[2] ?? m[3]);
      if (target && importedBy.has(target)) importedBy.get(target).add(slash(file));
    }
  }
  const unusedFiles = [...importedBy].filter(([f, by]) => by.size === 0 && !entryText.includes(basename(f)) && !/src\/main\.js$/.test(f)).map(([f]) => f);
  const testOnly = [...importedBy].filter(([, by]) => by.size > 0 && [...by].every((b) => !b.startsWith('src/'))).map(([f]) => f);

  const exportsOf = (text) => {
    const names = new Set();
    for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
    for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) { const n = part.trim().split(/\s+as\s+/).pop(); if (n) names.add(n); }
    return [...names];
  };
  const unusedExports = [];
  const testOnlyExports = [];
  for (const [file, text] of texts) {
    for (const name of exportsOf(text)) {
      const word = new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`);
      const inSrc = [...texts].some(([f, t]) => f !== file && word.test(t));
      const inOthers = otherTexts.some(([, t]) => word.test(t));
      if (!inSrc && !inOthers) unusedExports.push(`${slash(file)}: ${name}`);
      else if (!inSrc) testOnlyExports.push(`${slash(file)}: ${name}`);
    }
  }
  const defs = new Map();
  for (const [file, text] of texts) {
    for (const m of text.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)|^(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/gm)) {
      const n = m[1] ?? m[2];
      if (!defs.has(n)) defs.set(n, []);
      defs.get(n).push(slash(relative('.', file)));
    }
  }
  const duplicates = [...defs].filter(([, files]) => new Set(files).size > 1).map(([n, files]) => `${n}: ${[...new Set(files)].join(', ')}`);
  return { unusedFiles, testOnly, unusedExports, testOnlyExports, duplicates };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = analyze();
  for (const [title, list] of Object.entries(r)) { console.log(`\n## ${title} (${list.length})`); list.forEach((x) => console.log(`  ${x}`)); }
}
