// G: the login id never reaches records, exports, reports or logs on the client. Tests only.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rawCsv, scoresCsv } from '../../src/counselor/csvExport.js';
import { buildReport } from '../../src/report/buildReport.js';
import { createEmptySettings } from '../../src/designer/model.js';
import { allTablesCsv, settingsToJson } from '../../src/designer/io.js';

const LOGIN = 'secret.login.name';
const unit = (i, t) => ({ id: `t${i}:1`, tags: [t], measures: t === 'COR' ? { rt_ms: 500 } : {}, attrs: { trialId: `t${i}` } });
// a record as the app writes it (participant CODE only) plus hostile extras: a stray loginId at top level and inside data that no export may copy
const record = (id, extra = {}) => ({ id, userId: 'S-0001', activityId: 'song_word', sessionId: id, kind: 'session', recordedAt: '2026-12-01T01:00:00.000Z', mode: 'regular', partial: false, completedTrials: 3,
  data: { status: 'completed', units: [unit(1, 'COR'), unit(2, 'OMI'), unit(3, 'COR')], loginId: LOGIN }, loginId: LOGIN, ...extra });

describe('client exports and report outputs contain the participant code only', () => {
  const records = [record('a'), record('b', { recordedAt: '2026-12-02T01:00:00.000Z' })];
  const model = buildReport({ records, settings: null, range: null, now: '2026-12-03T03:00:00.000Z', userId: 'S-0001', excludedRecordIds: [] });
  it('the report model and its text', () => { expect(JSON.stringify(model)).not.toContain(LOGIN); expect(JSON.stringify(model)).not.toMatch(/"loginId"/); expect(model.userId).toBe('S-0001'); });
  it('score CSV and raw CSV', () => {
    for (const text of [scoresCsv(model, { basis: '설계자 설정 버전 1' }), rawCsv(records, { range: null, excludedRecordIds: [] })]) { expect(text).not.toContain(LOGIN); expect(text).not.toMatch(/loginId|로그인 아이디/); expect(text).toContain('S-0001'); }
  });
  it('designer settings JSON and CSV exports', () => {
    const s = createEmptySettings();
    expect(settingsToJson(s)).not.toMatch(/loginId/);
    for (const f of allTablesCsv(s)) expect(f.text).not.toMatch(/loginId/);
  });
});

describe('static guard: only the sign-in / account code may mention a login id', () => {
  const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : (p.endsWith('.js') ? [p] : []); });
  const hits = walk('src').filter((f) => /loginId|login_id/i.test(readFileSync(f, 'utf8'))).map((f) => relative('.', f).replaceAll(String.fromCharCode(92), '/')).sort();
  it('no record / storage / export / report / results / counselor-screen source refers to a login id', () => {
    // sessionManager = the sign-in request, accounts/screens = the admin list, buildReport = only a comment saying it is NOT used
    expect(hits).toEqual(['src/accounts/screens.js', 'src/auth/sessionManager.js', 'src/report/buildReport.js']);
  });
  it('the server records path (records, notes, audit) does not mention it either', () => {
    const svc = readFileSync('server/services.js', 'utf8');
    const audit = svc.split('\n').filter((l) => /audit\(/.test(l) && /loginId/.test(l));
    expect(audit).toEqual([]);
  });
});
