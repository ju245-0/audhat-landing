// @vitest-environment jsdom
// B2a client: counselor screens over a fake server API (no network), CSV export, exclusion handling in buildReport.
import { afterEach, describe, expect, it } from 'vitest';
import { buildReport } from '../../src/report/buildReport.js';
import { rawCsv, scoresCsv } from '../../src/counselor/csvExport.js';
import { createServerCounselorData } from '../../src/counselor/serverData.js';
import { createServerCounselorScreens } from '../../src/counselor/serverScreens.js';
import { h, mount } from '../../src/ui/dom.js';

const NOW = '2026-12-03T03:00:00.000Z';
const unit = (id, tags, rt = 500) => ({ id, tags, measures: { rt_ms: rt }, attrs: {} });
const sess = (id, over = {}) => ({ id, userId: 'S-0001', activityId: 'song_word', sessionId: id, kind: 'session', recordedAt: '2026-12-02T01:00:00.000Z', mode: 'regular', partial: false, completedTrials: 2, data: { status: 'completed', units: [unit('a', ['HIT']), unit('b', ['OMI'], null)], raw: [], presented: [], settings: {} }, ...over });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];

/** A tiny fake of the counselor endpoints. */
function fakeApi({ subjects, records = [], notes = [] }) {
  const calls = [];
  const log = () => { const m = new Map(); for (const n of notes) if (n.recordId) m.set(n.recordId, n.entryType === 'exclusion'); return { notes, excludedRecordIds: [...m].filter(([, v]) => v).map(([k]) => k) }; };
  const res = (body, status = 200) => ({ status, ok: status < 300, body });
  return {
    calls,
    get: async (path) => {
      calls.push(['GET', path]);
      if (path === '/subjects') return res({ subjects });
      if (path.includes('/raw-records')) return res({ records: records.map((r) => ({ clientRecordId: r.id, record: r })), nextCursor: null, total: records.length });
      if (path.includes('/settings')) return res({ active: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 2 }, used: [{ ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1, records: 1 }, { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 2, records: 1 }], selected: { settingsUsed: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 2 }, document: null } });
      if (path.endsWith('/consultations')) return res({ code: 'S-0001', versions: [], current: [] });
      if (path.endsWith('/notes')) return res(log());
      return res({}, 404);
    },
    post: async (path, body) => {
      calls.push(['POST', path, body]);
      const n = { id: notes.length + 1, entryType: body.entryType ?? 'note', text: body.text ?? body.reason ?? '', recordId: body.recordId ?? null, reason: body.reason ?? null, createdAt: '2026-12-03T00:00:00.000Z' };
      notes.push(n); return res(n, 201);
    },
  };
}
let root;
afterEach(() => { root?.remove(); root = null; });
function setup(api, extra = {}) {
  root = document.createElement('div'); document.body.append(root);
  const frame = (...c) => mount(root, h('main', { class: 'wrap' }, ...c));
  let printed = 0;
  const screens = createServerCounselorScreens({ frame, data: createServerCounselorData({ api }), print: () => { printed += 1; }, now: () => NOW, ...extra });
  return { screens, printed: () => printed };
}
const SUBJ = [{ code: 'S-0001', recordCount: 2, lastRecordAt: '2026-12-02T01:00:00.000Z', settingsSource: { ownerType: 'DESIGNER', version: 2 } }];

describe('buildReport with exclusions', () => {
  const recs = [sess('keep'), sess('drop', { recordedAt: '2026-12-02T02:00:00.000Z', data: { status: 'completed', units: [unit('a', ['OMI']), unit('b', ['OMI'])], raw: [], presented: [], settings: {} } })];
  it('left-out sessions vanish from every number and are counted as corrections; the input is untouched', () => {
    const before = JSON.stringify(recs);
    const all = buildReport({ records: recs, now: NOW, userId: 'S-0001' });
    const cut = buildReport({ records: recs, now: NOW, userId: 'S-0001', excludedRecordIds: ['drop'] });
    expect(all.corrections).toEqual({ count: 0, recordIds: [] });
    expect(cut.corrections).toEqual({ count: 1, recordIds: ['drop'] });
    expect(all.summary.situation.sessions).toBe(2); expect(cut.summary.situation.sessions).toBe(1);
    expect(JSON.stringify(recs)).toBe(before);
  });
  it('unknown ids are ignored', () => { expect(buildReport({ records: recs, now: NOW, excludedRecordIds: ['nope'] }).corrections.count).toBe(0); });
});

describe('csv', () => {
  it('scores and raw rows carry the participant code only; formulas are neutralised; quotes escaped', () => {
    const model = buildReport({ records: [sess('keep')], now: NOW, userId: 'S-0001', excludedRecordIds: [] });
    const s = scoresCsv(model, { basis: '설계자 설정 버전 2' });
    expect(s.startsWith('\uFEFF참가자 코드')).toBe(true); expect(s).toContain('S-0001'); expect(s).toContain('설계자 설정 버전 2');
    const r = rawCsv([sess('keep'), sess('x', { userId: '=cmd' }), sess('f', { kind: 'flow' })], { excludedRecordIds: ['x'], nameOf: (id) => `"${id}"` });
    const lines = r.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 2 + 2); // header + 2 units each of two session records (the flow is skipped)
    expect(r).toContain("'=cmd"); expect(r).toContain('"""song_word"""'); expect(lines.filter((l) => l.includes(',예,'))).toHaveLength(2);
    expect(r).not.toMatch(/loginId/);
  });
});

describe('screens', () => {
  it('empty state when no subject is linked', async () => {
    setup(fakeApi({ subjects: [] })).screens.showList();
    await until(() => q('.counselor-empty'), 'empty');
    expect(q('.counselor-empty').textContent).toContain('연결된 참가자가 없어요');
  });
  it('lists linked subjects with counts, opens one, and shows the settings used', async () => {
    const api = fakeApi({ subjects: SUBJ, records: [sess('r1'), sess('r2')] });
    const { screens } = setup(api); screens.showList();
    await until(() => q('.participant'), 'list');
    expect(q('h2').textContent).toBe('Results'); expect(document.body.textContent).not.toContain('연결된 참가자의 기록을 읽기만');
    q('.participant-open').click();
    await until(() => q('.top-detail'), 'subject');
    expect(qa('.top-tab').map((b) => b.textContent)).toEqual(['Brief Report', '상세 기록']);
    expect(q('.settings-used')).toBeNull(); expect(q('.settings-select')).toBeNull(); expect(document.body.textContent).not.toMatch(/점수 계산에 쓸 설정|정정 \d+건 반영|내장 기본값으로 계산/);
    q('.top-detail').click(); await sleep(0);
    expect(qa('.cx-day-select option').length).toBeGreaterThan(0);
  });
  it('exclusion needs a reason, is sent to the server, and the row is marked; unexclude sends a revoke', async () => {
    const api = fakeApi({ subjects: SUBJ, records: [sess('r1')] });
    const { screens } = setup(api); await screens.showSubject('S-0001'); q('.top-detail').click(); await sleep(0);
    q('.exclude').click();
    await until(() => q('.exclude-confirm'), 'form');
    q('.exclude-confirm').click();
    expect(q('.reason-msg').textContent).toContain('사유'); expect(api.calls.filter((c) => c[0] === 'POST')).toHaveLength(0);
    q('.reason-input').value = '자리를 비움'; q('.exclude-confirm').click();
    await until(() => q('.is-excluded'), 'excluded');
    expect(api.calls.find((c) => c[0] === 'POST')[2]).toEqual({ entryType: 'exclusion', recordId: 'r1', reason: '자리를 비움' });
    q('.unexclude').click();
    await until(() => !q('.is-excluded') && api.calls.filter((c) => c[0] === 'POST').length === 2, 'revoked');
    expect(api.calls.filter((c) => c[0] === 'POST')[1][2]).toMatchObject({ entryType: 'exclusion_revoked', recordId: 'r1' });
  });
  it('adds a note on the 상세 기록 tab; the removed report buttons are gone', async () => {
    const api = fakeApi({ subjects: SUBJ, records: [sess('r1')], notes: [] });
    const { screens } = setup(api); await screens.showSubject('S-0001'); q('.top-detail').click(); await sleep(0);
    q('.note-input').value = '관찰 메모'; q('.note-save').click();
    await until(() => api.calls.some((c) => c[0] === 'POST' && c[2].text === '관찰 메모'), 'note');
    await until(() => q('.note-row'), 'note shown');
    for (const sel of ['.open-report', '.export-scores', '.export-raw', '.print-page']) expect(q(sel)).toBeNull();
    expect(document.body.textContent).not.toMatch(/상세 리포트|점수 CSV|원자료 CSV|인쇄/);
  });
  it('an exclusion made by another counselor is shown with author, time and reason, and can be revoked by this one', async () => {
    const notes = [{ id: 1, entryType: 'exclusion', text: '졸음', recordId: 'r1', reason: '졸음', counselorCode: 'C-0002', createdAt: '2026-12-03T00:00:00.000Z' }];
    const api = fakeApi({ subjects: SUBJ, records: [sess('r1')], notes });
    const { screens } = setup(api); await screens.showSubject('S-0001'); q('.top-detail').click(); await sleep(0);
    expect(q('.excluded-badge').textContent).toContain('C-0002'); expect(q('.excluded-badge').textContent).toContain('졸음');
    q('.unexclude').click(); await until(() => api.calls.some((c) => c[0] === 'POST' && c[2].entryType === 'exclusion_revoked'), 'revoke');
  });
  it('a failed load shows the message with a retry button', async () => {
    const api = fakeApi({ subjects: SUBJ }); api.get = async () => ({ status: 403, ok: false, body: { message: '권한이 없어요' } });
    setup(api).screens.showList();
    await until(() => q('.error-fact'), 'error');
    expect(q('.error-fact').textContent).toBe('권한이 없어요'); expect(q('.retry')).toBeTruthy();
  });
});
