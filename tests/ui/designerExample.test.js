// @vitest-environment jsdom
// Designer mode: example (예시) values, reset buttons, 활동–요소 연결 checks, and the 개인화 배정 page. Numbers here are test fixtures only.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { getActiveDesigner, setActiveDesigner } from '../../src/designer/active.js';
import { NAV } from '../../src/designer/screens.js';
import shippedPreset from '../../src/config/designerPreset.json';

const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const typeCell = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); return el; };
const cell = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
const STARTER = {
  format: 'audhat-designer-settings', allExamples: true, schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '',
  activityScoreWeights: { song_word: { correct: 10, errors: { OMI: 2, LAT: 5 } } },
  activityElementLinks: { song_word: { sustained: 0.7, selective: 0.3 } },
};

let app = null; let store;
afterEach(() => { app?.dispose(); app = null; setActiveDesigner(null); });

function open(designerPreset = EMPTY_PRESET) {
  store = createMemoryDesignerStore({ now: () => new Date('2026-11-20T09:00:00.000Z') });
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  app = createApp({ root, services: {
    storage: createMemoryStorage(), designerStore: store, ...(designerPreset ? { designerPreset } : {}), personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: () => {}, now: () => new Date('2026-11-20T09:00:00.000Z'), confirm: () => true,
  } });
  app.start();
}
const EMPTY_PRESET = { format: 'audhat-designer-settings', schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {}, personalization: {} };
const enter = async () => { q('.designer-toggle').click(); await until(() => q('table.designer-table') || q('.designer-nav'), 'designer'); };
const STAGE_IDS = ['values', 'indicators', 'elements', 'score'];
const nav = async (id) => { // the four weight pages are now stage tabs inside 활동별 가중치·연결
  if (STAGE_IDS.includes(id)) { q('.nav-weights').click(); await until(() => q('.nav-weights.current'), 'weights'); q(`.stage-${id}`).click(); await until(() => q(`.stage-${id}[aria-selected="true"]`), id); return; }
  q(`.nav-${id}`).click(); await until(() => q(`.nav-${id}.current`), id);
};
const saveOnly = async (note = '메모') => { q('.save-note').value = note; q('.save').click(); await until(() => /저장했어요/.test(q('.save-status').textContent), 'saved'); };
/** Since B2b saving only creates a version; this uses the newest one through the history page (with the confirmation) and returns to the page the test was on. */
const useLatest = async () => {
  const here = [...qa('.designer-nav button').find((b) => b.classList.contains('current')).classList].find((c) => c.startsWith('nav-'));
  q('.nav-history').click(); await until(() => q('.versions tr[data-version] .activate'), 'history');
  q('.versions tr[data-version] .activate').click(); await until(() => q('.activate-yes'), 'confirm'); q('.activate-yes').click();
  await until(() => !q('.activate-confirm') && q('.active-marker'), 'activated'); if (here !== 'nav-history') { q(`.${here}`).click(); await until(() => !q('.versions'), 'left history'); }
};
const save = async (note = '메모') => { await saveOnly(note); await useLatest(); };
globalThis.confirm = () => true; // eslint-disable-line no-undef

describe('with an EMPTY preset the screens are as before', () => {
  it('no version is seeded, no badge, no example note, the menu has 개인화 배정', async () => {
    open();
    await enter();
    await until(() => q('.designer-top').textContent.includes('없음(전부 미정)'), 'label');
    expect(await store.listDesignerSettings()).toEqual([]);
    expect(qa('.example-badge').length).toBe(0);
    expect(q('.example-note')).toBeNull();
    expect(qa('.designer-nav button').map((b) => b.textContent)).toEqual(NAV.map(([, l]) => l));
    expect(NAV.map(([, l]) => l)).toContain('개인화 배정');
  });
});

describe('example values', () => {
  it('a preset with values is seeded as version 1; its cells show an 예시 badge and the note; editing a cell removes its marker', async () => {
    open(STARTER);
    await until(async () => (await store.listDesignerSettings()).length === 1 && getActiveDesigner(), 'seeded');
    expect(getActiveDesigner().exampleCells.activityScoreWeights.song_word.correct).toBe(true);
    await enter();
    await until(() => q(cell('song_word', 'correct'))?.value === '10', 'cell');
    expect(q('.example-note').textContent).toContain('예시 가중치로 계산됨');
    const row = q('tr[data-row="song_word"]');
    expect(row.querySelectorAll('.example-badge').length).toBe(3);
    expect(row.querySelector('.example-badge').title).toContain('예시값');
    expect(q(cell('song_word', 'correct')).classList.contains('cell-example')).toBe(true);
    typeCell(cell('song_word', 'OMI'), '3');
    expect(row.querySelectorAll('.example-badge').length).toBe(2);
    expect(q(cell('song_word', 'OMI')).classList.contains('cell-example')).toBe(false);
    await save('고침');
    expect(getActiveDesigner().exampleCells.activityScoreWeights.song_word).toEqual({ correct: true, LAT: true });
    expect(getActiveDesigner().activityScoreWeights.song_word.errors.OMI).toBe(3);
  });
  it('예시값으로 되돌리기: one table -> a NEW version, history kept; the whole document too', async () => {
    open(STARTER);
    await until(async () => (await store.listDesignerSettings()).length === 1, 'seeded');
    await enter(); await until(() => q(cell('song_word', 'correct'))?.value === '10', 'cell');
    typeCell(cell('song_word', 'correct'), '99'); await save('고침');
    expect((await store.listDesignerSettings()).length).toBe(2);
    q('.reset-example[data-table="activityScoreWeights"]').click();
    await until(async () => (await store.listDesignerSettings()).length === 3, 'reset saved');
    await useLatest();
    const list = await store.listDesignerSettings();
    expect(list.map((x) => x.settingsVersion)).toEqual([1, 2, 3]);
    expect(getActiveDesigner().activityScoreWeights.song_word.correct).toBe(10);
    expect((await store.getDesignerSettings(2)).activityScoreWeights.song_word.correct).toBe(99); // history intact
    await until(() => q(cell('song_word', 'correct'))?.value === '10', 'redrawn');
    await nav('links'); typeCell(cell('song_word', 'sustained'), '0.2'); await save('links');
    await nav('history');
    q('.reset-example-all').click();
    await until(async () => (await store.listDesignerSettings()).length === 5, 'reset all');
    await useLatest();
    expect(getActiveDesigner().activityElementLinks.song_word.sustained).toBe(0.7);
  });
  it('a declined confirmation changes nothing', async () => {
    open(STARTER);
    await until(async () => (await store.listDesignerSettings()).length === 1, 'seeded');
    await enter(); await until(() => q('.reset-example'), 'button');
    const old = globalThis.confirm; globalThis.confirm = () => false;
    q('.reset-example[data-table="activityScoreWeights"]').click();
    globalThis.confirm = old;
    await new Promise((r) => setTimeout(r, 20));
    expect((await store.listDesignerSettings()).length).toBe(1);
  });
});

describe('활동–요소 연결 checks', () => {
  it('shows the row sums, the totals, and warnings; they update when a cell changes', async () => {
    open(); await enter(); await nav('links');
    expect(q('.links-check')).not.toBeNull();
    expect(q('.links-warnings')).toBeNull();
    typeCell(cell('song_word', 'sustained'), '0.7'); typeCell(cell('song_word', 'selective'), '0.2');
    expect(q('tr[data-activity="song_word"] .row-sum').textContent).toBe('0.9');
    expect(q('tr[data-activity="song_word"]').classList.contains('sum-bad')).toBe(true);
    expect(q('.links-warnings').textContent).toContain('합이 0.9');
    expect(q('.links-warnings').textContent).toContain('하나에만');
    typeCell(cell('song_word', 'selective'), '0.3');
    expect(q('tr[data-activity="song_word"]').classList.contains('sum-bad')).toBe(false);
    expect(q('.totals').textContent).toContain('0.7');
    typeCell(cell('song_word', 'sustained'), '0.2'); typeCell(cell('song_word', 'selective'), '0.2');
    typeCell(cell('song_word', 'switching'), '0.2'); typeCell(cell('song_word', 'inhibition'), '0.2'); typeCell(cell('song_word', 'working_memory'), '0.2');
    expect(q('.links-warnings').textContent).toContain('0.4 이상');
    await save('x'); // warnings never block saving
  });
});

describe('개인화 배정 page', () => {
  it('shows the defaults as placeholders, saves values in doc.personalization (3-state: blank = default), and keeps them after a reload of the page', async () => {
    open(); await enter(); await nav('allocation');
    expect(qa('[data-input^="rankRatios."]').map((i) => i.placeholder)).toEqual(['6', '5', '4', '3', '3']);
    expect(q('[data-input="activitiesPerDay"]').placeholder).toBe('3');
    expect(q('[data-input="minutes.dictation"]').placeholder).toBe('5');
    typeCell('[data-input="rankRatios.1"]', '8');
    typeCell('[data-input="activitiesPerDay"]', '2');
    q('[data-input="recomputePolicy"]').value = 'weekly'; q('[data-input="recomputePolicy"]').dispatchEvent(new Event('change', { bubbles: true }));
    typeCell('[data-input="activityScoreInfluence"]', '1.5');
    typeCell('[data-input="tiebreak"]', 'dictation, song_word');
    q('[data-element="working_memory"]').click();
    q('.add-schedule').click();
    typeCell('.schedule-table [data-input="toDay"]', '3');
    await save('개인화');
    const p = getActiveDesigner().personalization;
    expect(p.rankRatios).toEqual([8, null, null, null, null]);
    expect(p.activitiesPerDay).toBe(2); expect(p.recomputePolicy).toBe('weekly'); expect(p.activityScoreInfluence).toBe(1.5);
    expect(p.tiebreak).toEqual(['dictation', 'song_word']);
    expect(p.elementsInRanking).toEqual(['selective', 'sustained', 'switching', 'inhibition']);
    expect(p.daySchedule).toEqual([{ fromDay: 1, toDay: 3, mode: 'allocation' }]);
    await nav('score'); await nav('allocation');
    expect(q('[data-input="rankRatios.1"]').value).toBe('8');
    expect(q('[data-input="rankRatios.2"]').value).toBe('');
    typeCell('[data-input="rankRatios.1"]', ''); typeCell('[data-input="activitiesPerDay"]', '');
    expect(getActiveDesigner().personalization.activitiesPerDay).toBe(2); // not saved yet
  });
  it('a bad value is flagged and not applied; an invalid combination is an error that blocks saving', async () => {
    open(); await enter(); await nav('allocation');
    typeCell('[data-input="activitiesPerDay"]', 'abc');
    expect(q('[data-input="activitiesPerDay"]').classList.contains('cell-bad')).toBe(true);
    typeCell('[data-input="activitiesPerDay"]', '0');
    q('.save-note').value = 'x'; q('.save').click();
    await until(() => /오류가 있어서/.test(q('.save-status').textContent), 'blocked');
    expect(await store.listDesignerSettings()).toEqual([]);
  });
  it('example markers on personalization values show a badge and disappear when the value is edited', async () => {
    open({ ...STARTER, personalization: { activitiesPerDay: 4 } });
    await until(async () => (await store.listDesignerSettings()).length === 1, 'seeded');
    await enter(); await nav('allocation');
    expect(q('[data-field="activitiesPerDay"] .example-badge')).not.toBeNull();
    expect(q('[data-input="activitiesPerDay"]').value).toBe('4');
    typeCell('[data-input="activitiesPerDay"]', '5');
    expect(q('[data-field="activitiesPerDay"] .example-badge')).toBeNull();
  });
  it('최소 노출 / 활동 점수 기간 / 방식 칸: placeholders are the defaults, the load ratio shows and warns above 0.6, values are saved', async () => {
    open(); await enter(); await nav('allocation');
    expect(q('[data-input="activityScoreWindowDays"]').placeholder).toBe('7');
    expect(q('[data-input="minExposureWindowDays"]').placeholder).toBe('7');
    expect(q('[data-input="minExposure.dictation"]').placeholder).toBe('1');
    expect(q('[data-input="recomputePolicy"]').closest('.alloc-field').textContent).toContain('한 번만');
    expect(q('.min-exposure-check').textContent).toContain('= 0.381'); // 8 / (3 x 7)
    expect(q('.min-exposure-check').classList.contains('warn')).toBe(false);
    typeCell('[data-input="minExposure.dictation"]', '5'); typeCell('[data-input="minExposure.song_word"]', '5');
    expect(q('.min-exposure-check').classList.contains('warn')).toBe(true); // 16 > 12.6
    expect(q('.min-exposure-check').textContent).toContain('0.762');
    typeCell('[data-input="minExposure.dictation"]', '0'); typeCell('[data-input="minExposure.song_word"]', '');
    typeCell('[data-input="activityScoreWindowDays"]', '10'); typeCell('[data-input="minExposureWindowDays"]', '14');
    q('[data-input="minExposureMode"]').value = 'end'; q('[data-input="minExposureMode"]').dispatchEvent(new Event('change', { bubbles: true }));
    await save('최소 노출');
    expect(getActiveDesigner().personalization).toMatchObject({ activityScoreWindowDays: 10, minExposureWindowDays: 14, minExposureMode: 'end', minExposure: { dictation: 0 } });
    typeCell('[data-input="activityScoreWindowDays"]', '2.5');
    q('.save-note').value = 'x'; q('.save').click();
    await until(() => /오류가 있어서/.test(q('.save-status').textContent), 'blocked');
  });
});

describe('the shipped example preset in the screens', () => {
  it('①→② shows unit_ratio / time definitions with example badges; the preview computes them (time values marked approximate for speech activities)', async () => {
    open(shippedPreset);
    await until(async () => (await store.listDesignerSettings()).length === 1 && getActiveDesigner(), 'seeded');
    await enter();
    await nav('values');
    const sel = (row) => q(`tr[data-row="${row}"] select.row-attr`);
    expect(sel('crj_acc').value).toBe('unit_ratio:any');
    expect([...sel('crj_acc').options].map((o) => o.value)).toContain('time:median');
    expect(sel('rt_mean_ms').value).toBe('time:mean');
    expect(qa('.example-badge').length).toBeGreaterThan(0);
    await nav('preview'); q('.preview-run').click();
    await until(() => q('.preview-activity'), 'preview');
    expect(q('.preview-out').textContent).toContain('② crj_acc');
    expect(q('.preview-out').textContent).toContain('② rt_mean_ms');
    expect(q('.preview-activity[data-activity="dictation"]').textContent).toContain('음성 입력이면 대략값');
    expect(q('.preview-activity[data-activity="voice_reaction"]').textContent).not.toContain('음성 입력이면 대략값');
  });
});
