// Step 8 hygiene: .gitignore keeps participant data and secrets out; the static scans are part of the normal test run; only the framework and the
// flow write records, and the record contract refuses derived score keys (so no module can store scores).
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createMemoryStorage } from '../src/storage/index.js';

const gitignore = readFileSync('.gitignore', 'utf-8').split(/\r?\n/).map((l) => l.trim());
const walk = (d, out = []) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p); } return out; };

describe('.gitignore', () => {
  it('covers secrets, builds, caches, participant data and exports', () => {
    for (const line of ['node_modules/', '.env', '.env.*', 'dist/', '**/data/accounts.json', '**/data/sessions/', 'SESSION_*.json', 'SESSION_*.jsonl', 'SESSION_*.csv', 'exports/', '.vitest/', '*.pem', '*.key']) {
      expect(gitignore, line).toContain(line);
    }
  });
  it('no tracked file looks like a secret or participant data (env, keys, accounts, session or export files)', () => {
    const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf-8' }).split('\n').filter(Boolean);
    const bad = tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !/\.example$/.test(f) || /\.(pem|key)$/.test(f) || /(^|\/)accounts\.json$/.test(f) || /(^|\/)SESSION_/.test(f) || /\/sessions\//.test(f) || /\.(csv|jsonl)$/.test(f) || /(^|\/)exports\//.test(f));
    expect(bad).toEqual([]);
  });
});

describe('the scans are part of the normal test run', () => {
  it('privacy, browser-binding and forbidden-word scans have tests (they run with npm test)', () => {
    for (const [file, mention] of [['tests/privacy.test.js', 'checkPrivacy'], ['tests/bindingScan.test.js', 'scanDirs'], ['tests/forbiddenWords.test.js', 'checkForbiddenWords']]) {
      expect(readFileSync(file, 'utf-8'), file).toContain(mention);
    }
  });
});

describe('records are written only by the framework and the flow; derived scores are refused', () => {
  it('saveRecord is called only from runner.js, flowRecords.js and sessionFlow.js (outside src/storage)', () => {
    const callers = walk('src').filter((f) => !f.split(String.fromCharCode(92)).join('/').startsWith('src/storage/')).filter((f) => /\.saveRecord\(/.test(readFileSync(f, 'utf-8'))).map((f) => f.split(String.fromCharCode(92)).join('/'));
    expect(callers.sort()).toEqual(['src/activities/framework/runner.js', 'src/flow/flowRecords.js', 'src/flow/sessionFlow.js']);
  });
  it('a record with a derived score key (any depth, any letter case) is rejected by the storage contract', async () => {
    const storage = createMemoryStorage();
    const base = { userId: 'P1', activityId: 'dictation', sessionId: 's', kind: 'session', recordedAt: '2026-11-19T00:00:00.000Z', mode: 'regular', partial: false, completedTrials: 0 };
    for (const key of ['score', 'activityScore', 'element_score', 'IndicatorScore', 'points', 'grade', 'rating']) {
      await expect(storage.saveRecord({ ...base, data: { units: [], nested: [{ [key]: 1 }] } }), key).rejects.toThrow(/derived scores/);
    }
    await expect(storage.saveRecord({ ...base, data: { units: [], scoredText: 'ok' } })).resolves.toBeTruthy(); // "scoredText" is text, not a score key
  });
});
