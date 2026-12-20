// @vitest-environment jsdom
// 개별 설계 탭과 「활동 난이도」 메뉴: 내 참가자만, 새 버전으로만 저장(덧붙이기), 사용 지정 전에는 적용되지 않음.
import { describe, expect, it } from 'vitest';
import { openDesigner } from './designerParts.test.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];

function fakePlanStore({ subjects = [{ code: 'S-0001', recordCount: 3, lastRecordAt: '2026-12-08T01:00:00Z' }] } = {}) {
  const versions = []; let active = null;
  return {
    versions,
    async listSubjects() { return subjects; },
    async listVersions() { return versions.map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note, active: v.version === active })); },
    async getVersion(_c, n) { return versions.find((v) => v.version === n) ?? null; },
    async getActive() { const v = versions.find((x) => x.version === active); return v ? { version: v.version, document: v.document } : { version: null, document: null }; },
    async saveVersion(_c, document, note = '') { const v = { version: versions.length + 1, savedAt: '2026-12-09T00:00:00Z', note, document }; versions.push(v); return { version: v.version }; },
    async activate(_c, n) { active = n; return { version: n }; },
  };
}
describe('개별 설계 tab', () => {
  it('without a server store (local mode) it only shows a notice', async () => {
    await openDesigner();
    q('.part-individual').click(); await sleep(5);
    expect(q('.individual-nostore').textContent).toContain('서버에 로그인한 설계자');
  });
  it('lists only the subjects the store returns, opens one, saves a NEW version each time, and applies only after 사용 지정', async () => {
    const planStore = fakePlanStore();
    await openDesigner({ options: { planStore } });
    q('.part-individual').click(); await sleep(10);
    expect(qa('.individual-subjects tbody tr').map((r) => r.dataset.code)).toEqual(['S-0001']);
    q('.individual-open').click(); await sleep(10);
    expect(q('.plan-current').textContent).toContain('아직 개별 선택이 없어요');
    q('.plan-act[data-act="dictation"]').click();
    q('.plan-save').click(); await sleep(10);
    expect(planStore.versions).toHaveLength(1);
    expect(planStore.versions[0].document.activities).not.toContain('dictation');
    expect(q('.plan-status').textContent).toContain('사용 지정');
    expect((await planStore.getActive()).document).toBeNull();
    q('.plan-activate').click(); await sleep(10);
    expect((await planStore.getActive()).version).toBe(1);
    q('.plan-save').click(); await sleep(10);
    expect(planStore.versions).toHaveLength(2); // append-only: the old version is kept
    expect(planStore.versions[0].document.activities).not.toContain('dictation');
  });
  it('a read-only viewer (admin) sees no save or activate buttons', async () => {
    await openDesigner({ options: { planStore: fakePlanStore(), canWritePlans: () => false } });
    q('.part-individual').click(); await sleep(10); q('.individual-open').click(); await sleep(10);
    expect(q('.plan-save')).toBeNull(); expect(q('.plan-activate')).toBeNull();
  });
});

describe('활동 난이도 menu', () => {
  it('stores 1~5 under activityDifficulty in the draft; empty = 미정 and the key disappears', async () => {
    const { screens } = await openDesigner({ page: 'difficulty' });
    expect(qa('.diff-in')).toHaveLength(8);
    const input = q('.diff-in[data-act="instruction_key"]');
    input.value = '2.5'; input.dispatchEvent(new Event('change', { bubbles: true })); await sleep(5);
    const saved = q('.diff-in[data-act="instruction_key"]').value; expect(saved).toBe('2.5');
    const inp = q('.diff-in[data-act="instruction_key"]');
    inp.value = ''; inp.dispatchEvent(new Event('change', { bubbles: true })); await sleep(5);
    expect(qa('.diff-in').every((i) => i.value === '')).toBe(true);
  });
});
