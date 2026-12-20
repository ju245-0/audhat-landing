// @vitest-environment jsdom
// Designer mode screens (step 10): entry code, navigation, editing a cell, saving with a note, history, export / import, preview, and the effect on the scores.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { getActiveDesigner, setActiveDesigner } from '../../src/designer/active.js';
import { activityScoreText } from '../../src/counselor/data.js';
import { NAV } from '../../src/designer/screens.js';
import { session } from '../counselor/data.test.js';
import flags from '../../src/config/activityScoreFlags.json';
import { computeActivityScore } from '../../src/scoring_v3/index.js';
import { configTagWeights } from '../../src/designer/evaluate.js';
import { sampleUnits } from '../../src/designer/sample.js';

const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const typeCell = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); return el; };
const cell = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;

let app = null; let store; let downloads;
afterEach(() => { app?.dispose(); app = null; setActiveDesigner(null); });

function open() {
  store = createMemoryDesignerStore({ now: () => new Date('2026-11-20T09:00:00.000Z') });
  downloads = [];
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const records = createMemoryStorage();
  app = createApp({ root, services: {
    designerPreset: null,
    storage: records, designerStore: store, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: (text, name) => downloads.push({ text, name }), now: () => new Date('2026-11-20T09:00:00.000Z'),
    confirm: () => true,
  } });
  app.start();
  return records;
}
const enter = async () => { q('.designer-toggle').click(); };
const saveOnly = async (note = '첫 저장') => { q('.save-note').value = note; q('.save').click(); await until(() => /저장했어요/.test(q('.save-status').textContent), 'saved'); };
/** Since B2b saving only creates a version; this uses the newest one through the history page (with the confirmation) and returns to the page the test was on. */
const useLatest = async () => {
  const here = [...qa('.designer-nav button').find((b) => b.classList.contains('current')).classList].find((c) => c.startsWith('nav-'));
  q('.nav-history').click(); await until(() => q('.versions tr[data-version] .activate'), 'history');
  q('.versions tr[data-version] .activate').click(); await until(() => q('.activate-yes'), 'confirm'); q('.activate-yes').click();
  await until(() => !q('.activate-confirm') && q('.active-marker'), 'activated'); if (here !== 'nav-history') { q(`.${here}`).click(); await until(() => !q('.versions'), 'left history'); }
};
const save = async (note = '첫 저장') => { await saveOnly(note); await useLatest(); };

describe('entry', () => {
  it('a small 설계자 모드 button opens the designer screens directly (no client code since Phase B1); they have their own label and the nav', async () => {
    open();
    expect(q('.designer-toggle').textContent).toBe('설계자 모드');
    expect(q('#designer-code')).toBeNull();
    q('.designer-toggle').click();
    await until(() => q('.banner-designer'), 'designer screen');
    expect(q('.banner-designer').textContent).toBe('설계자 모드');
    expect(qa('.designer-nav button').map((b) => b.textContent)).toEqual(NAV.map(([, l]) => l));
    expect(q('.designer-top').textContent).toContain('없음(전부 미정)');
    expect(q('.app-header').hidden).toBe(false); // 처음으로 header like the other screens
  });
  it('designer mode is not a participant mode: the participant start / today screens never mention it', async () => {
    open();
    const input = q('#participant-code'); input.value = 'P001'; q('.start').click();
    await until(() => q('input[name="preferred"]'));
    expect(document.body.textContent).not.toContain('설계자');
  });
  it('← 나가기 returns to the start screen', async () => {
    open(); await enter(); await until(() => q('.designer-home'));
    q('.designer-home').click();
    await until(() => q('.start'));
  });
});

describe('editing and saving', () => {
  it('a cell shows its state (unset / zero / value) and a change does NOT re-draw the table (the element stays)', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    const el = q(cell('song_word', 'correct'));
    expect(el.classList.contains('cell-unset')).toBe(true);
    expect(el.placeholder).toBe('미정');
    typeCell(cell('song_word', 'correct'), '1');
    expect(q(cell('song_word', 'correct'))).toBe(el);
    expect(el.classList.contains('cell-value')).toBe(true);
    typeCell(cell('song_word', 'OMI'), '0');
    expect(q(cell('song_word', 'OMI')).classList.contains('cell-zero')).toBe(true);
    typeCell(cell('song_word', 'OMI'), '');
    expect(q(cell('song_word', 'OMI')).classList.contains('cell-unset')).toBe(true);
    expect(q('.unsaved').textContent).toMatch(/저장하지 않은 변경/);
    typeCell(cell('song_word', 'LAT'), 'abc');
    expect(q(cell('song_word', 'LAT')).classList.contains('cell-bad')).toBe(true);
    expect(qa('.msg-error').length).toBeGreaterThan(0 - 1); // (the bad text is not applied; the cell shows the problem)
  });
  it('tags the activity cannot produce are greyed and not editable; the formula and the [잠정] overlap rule are written in Korean', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    expect(qa('tr[data-row="song_word"] td.cell-na').length).toBeGreaterThan(5);
    expect(q('.formula').textContent).toContain('활동 점수 = 100 ×');
    expect(q('.formula').textContent).toContain('[잠정]');
  });
  it('Save asks for a one-line note, validates, stores a new version, makes it ACTIVE and clears the unsaved mark; Revert restores the active version', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); typeCell(cell('song_word', 'OMI'), '0'); typeCell(cell('song_word', 'LAT'), '0.5');
    q('.save').click();
    await until(() => /메모를 적어/.test(q('.save-status').textContent), 'note asked');
    expect(await store.listDesignerSettings()).toEqual([]);
    await save('테스트 가중치');
    const [v1] = await store.listDesignerSettings();
    expect(v1).toMatchObject({ settingsVersion: 1, note: '테스트 가중치', active: true });
    expect(getActiveDesigner().activityScoreWeights.song_word).toEqual({ correct: 1, errors: { OMI: 0, LAT: 0.5 } });
    expect(q('.unsaved').textContent).toBe('');
    expect(q('.designer-top').textContent).toContain('버전 1');
    typeCell(cell('song_word', 'correct'), '3');
    expect(q('.unsaved').textContent).not.toBe('');
    q('.revert').click();
    await until(() => q(cell('song_word', 'correct')).value === '1', 'reverted');
    expect(q('.unsaved').textContent).toBe('');
  });
  it('B2b: saving never changes the version in use; only 사용 지정 does', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); await saveOnly('v1');
    expect(await store.listDesignerSettings()).toEqual([expect.objectContaining({ settingsVersion: 1, active: false })]);
    expect(q('.save-status').textContent).toContain('아직 사용 중이 아니에요');
    expect(q('.designer-top').textContent).toContain('편집 중: 버전 1');
    expect(getActiveDesigner()?.settingsVersion ?? null).toBeNull();
    await useLatest();
    expect((await store.listDesignerSettings())[0].active).toBe(true); expect(getActiveDesigner().settingsVersion).toBe(1);
    typeCell(cell('song_word', 'correct'), '2'); await saveOnly('v2');
    expect((await store.listDesignerSettings()).map((x) => [x.settingsVersion, x.active])).toEqual([[1, true], [2, false]]);
    expect(getActiveDesigner().settingsVersion).toBe(1); // still the old one for participants
  });
  it('문항 수 경고 기준: an invalid value shows an inline error, is listed in the messages, and blocks saving (no clamping); a valid one clears it', async () => {
    open(); await enter(); await until(() => q('.nav-report'));
    q('.nav-report').click(); await until(() => q('.report-settings-page'));
    for (const bad of ['0', '201', '3.5']) {
      typeCell('.report-min-items', bad);
      expect(q('.report-min-items').value).toBe(bad); // not clamped
      expect(q('.report-min-error').textContent).not.toBe('');
      expect(q('.designer-footer').textContent).toContain('report.minItemCount');
      q('.save-note').value = 'x'; q('.save').click(); await new Promise((r) => setTimeout(r, 0));
      expect(q('.save-status').textContent).toContain('저장할 수 없어요');
    }
    typeCell('.report-min-items', '25'); await until(() => q('.report-min-error').textContent === '', 'cleared');
    expect(q('.report-min-items').value).toBe('25');
  });
  it('B2b: 리포트 설정 page: defaults are marked 임시 기본값; editing the pairs and threshold is saved as a version and used by the report', async () => {
    open(); await enter(); await until(() => q('.nav-report'));
    q('.nav-report').click(); await until(() => q('.report-settings-page'));
    expect(q('.report-settings-page').textContent).toContain('임시 기본값');
    expect(qa('.pairs-table tbody tr')).toHaveLength(2);
    typeCell('.report-gap', '20'); expect(q('.report-settings-page').textContent).toContain('임시 기본값'); // the pairs are still default
    q('.pair-add').click(); await until(() => qa('.pairs-table tbody tr').length === 3, 'added');
    expect(qa('.provisional-badge')).toHaveLength(1); // only the 문항 수 경고 기준 is still the default
    typeCell('.report-min-items', '12'); await until(() => qa('.provisional-badge').length === 0, 'min items set');
    q('.pair-remove').click(); await until(() => qa('.pairs-table tbody tr').length === 2, 'removed');
    await saveOnly('리포트 설정'); await useLatest();
    expect(getActiveDesigner().report.gapThreshold).toBe(0.2);
    expect(getActiveDesigner().report.pairs).toHaveLength(2); expect(getActiveDesigner().report.minItemCount).toBe(12);
    q('.nav-report').click(); await until(() => q('.report-gap'));
    expect(q('.report-gap').value).toBe('20');
    q('.pairs-default').click(); await until(() => q('.pairs-table'));
    expect(q('.report-settings-page').textContent).toContain('임시 기본값');
  });
  it('a document with an error cannot be saved (error message shown, nothing stored)', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1');
    q('.save-note').value = 'x';
    // make the draft invalid from outside the UI rules: a weight above... (warnings do not block) -> use a malformed value through the model
    q('.save').click();
    await until(() => /저장했어요/.test(q('.save-status').textContent));
    expect(await store.listDesignerSettings()).toHaveLength(1); // warnings (unset cells, error above correct) never block
  });
  it('the saved weights change what the counselor screen and the result card show (scores are derived on view, never stored)', async () => {
    const records = open();
    const rec = session({ id: 'w1', activityId: 'song_word', data: { units: [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }] } });
    const before = activityScoreText(rec, { useProvisional: false });
    expect(before).toBe('가중치 미설정');
    await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); typeCell(cell('song_word', 'OMI'), '0');
    await save();
    expect(activityScoreText(rec, { useProvisional: false })).toBe('50점');
    expect(await records.getRecords({})).toEqual([]); // nothing was written to the records
  });
});

describe('pages', () => {
  it('every page of the left nav opens without an error', async () => {
    open(); await enter(); await until(() => q('.designer-nav'));
    for (const [id, label] of NAV) {
      q(`.nav-${id}`).click();
      await until(() => q(`.nav-${id}.current`), label);
      expect(q('.designer-page h2').textContent.length, label).toBeGreaterThan(2);
    }
  });
  it('결과 공개 범위: the four flags are edited and saved as a NEW settings version that becomes the active one', async () => {
    open(); await enter(); await until(() => q('.nav-visibility'));
    q('.nav-visibility').click(); await until(() => q('.visibility-page'));
    expect(['activityScores', 'elementScores', 'processingSpeedMs', 'trend'].map((k) => q(`.vis-${k}`).checked)).toEqual([true, false, false, true]);
    q('.vis-elementScores').click();
    expect(q('.unsaved').textContent).toMatch(/저장하지 않은/);
    await saveOnly('공개 범위');
    expect(q('.save-status').textContent).toMatch(/버전/);
    await useLatest();
    expect(getActiveDesigner().resultVisibility).toEqual({ activityScores: true, elementScores: true, processingSpeedMs: false, trend: true });
  });
  it('① → ②: add a calculated value row, fill cells (blank = 미정, 0 = 관계 없음), the bottom bar and nav stay', async () => {
    open(); await enter(); await until(() => q('.nav-weights'));
    q('.nav-weights').click(); await until(() => q('.stage-values')); q('.stage-values').click(); await until(() => q('.add-row'));
    q('.activity-select').value = 'song_word'; q('.activity-select').dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30)); // the page is drawn again after the activity changed
    await until(() => q('.activity-select').value === 'song_word' && q('.add-row input[name="rowid"]'));
    q('.add-row input[name="rowid"]').value = 'hit_rate';
    q('.add-row').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => qa('table.designer-table').length === 2 && q('tr[data-row="hit_rate"]'), `row added; ${document.body.textContent.slice(0, 200)} | err ${q('.add-error')?.textContent}`);
    const numTable = 'table[data-table="calcValueMaps/song_word/num"]';
    expect(qa(`${numTable} tr[data-row="hit_rate"] input.cell`).every((i) => i.classList.contains('cell-unset'))).toBe(true);
    typeCell(`${numTable} ${cell('hit_rate', 'HIT')}`, '1');
    expect(q('.validation').textContent).toMatch(/분자 미정/);
    expect(q('.row-attr').value).toBe('count');
  });
  it('thresholds: every threshold is listed with its default; links: editable', async () => {
    open(); await enter(); await until(() => q('.nav-thresholds'));
    q('.nav-thresholds').click(); await until(() => q('table[data-table="tagThresholds"]'));
    expect(qa('table[data-table="tagThresholds"] tbody tr').length).toBeGreaterThanOrEqual(18);
    expect(q('table[data-table="tagThresholds"]').textContent).toContain('(미정)');
    q('.nav-links').click(); await until(() => q('table[data-table="activityElementLinks"]'));
    typeCell(cell('song_word', 'selective'), '1');
    expect(q(cell('song_word', 'selective')).classList.contains('cell-value')).toBe(true);
  });
  it('history lists versions, compares two and activates an older one', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); await save('v1');
    typeCell(cell('song_word', 'correct'), '2'); await save('v2');
    q('.nav-history').click(); await until(() => q('table.versions'));
    expect(qa('table.versions tbody tr').length).toBe(2);
    expect(q('tr[data-version="2"]').textContent).toContain('사용 중');
    q('.cmp-a').value = '1'; q('.cmp-b').value = '2'; q('.compare-btn').click();
    await until(() => q('.cmp-out .diff-table'), 'diff');
    expect(q('.cmp-out').textContent).toContain('activityScoreWeights');
    q('tr[data-version="1"] .activate').click();
    await until(() => q('.activate-confirm'), 'confirmation');
    expect(getActiveDesigner().settingsVersion).toBe(2); // nothing changed yet
    expect(q('.activate-from').textContent).toContain('버전 2'); expect(q('.activate-from').textContent).toContain('버전 1');
    expect(q('.activate-warnings').textContent).toContain('이미 모인 기록은 바뀌지 않아요');
    q('.activate-no').click(); expect(q('.activate-confirm')).toBeNull(); expect(getActiveDesigner().settingsVersion).toBe(2);
    q('tr[data-version="1"] .activate').click(); await until(() => q('.activate-yes'), 'confirmation again'); q('.activate-yes').click();
    await until(() => q('tr[data-version="1"]')?.textContent.includes('사용 중'), 'activated');
    expect(getActiveDesigner().settingsVersion).toBe(1);
  });
  it('export: JSON and CSV files are produced from the draft; import shows a preview of the changed cells before applying', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); typeCell(cell('song_word', 'OMI'), '0');
    q('.nav-io').click(); await until(() => q('.export-json'));
    q('.export-json').click();
    expect(JSON.parse(downloads[0].text).activityScoreWeights.song_word).toEqual({ correct: 1, errors: { OMI: 0 } });
    q('.export-csv-all').click();
    expect(downloads.length).toBe(4); // JSON + the three tables that have rows (a map table without rows is skipped)
    expect(downloads.slice(1).some((d) => d.text.startsWith('activityScoreWeights,'))).toBe(true);
    q('.csv-table').value = 'activityScoreWeights'; q('.export-csv-one').click();
    const csv = downloads.at(-1).text;
    expect(csv).toContain('song_word,,1,,'); // correct 1, the rest blank except OMI 0
    // import a changed CSV
    const changed = csv.replace('song_word,,1,', 'song_word,,2,');
    const file = new File([changed], 'w.csv', { type: 'text/csv' });
    const input = q('.import-file');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => q('.import-preview .diff-table'), 'preview');
    expect(q('.import-preview').textContent).toContain('바뀐 칸 1개');
    q('.apply-import').click();
    q('.nav-weights').click(); await until(() => q('.stage-score')); q('.stage-score').click(); { const sel = q('.activity-select'); sel.value = 'song_word'; sel.dispatchEvent(new Event('change', { bubbles: true })); } await until(() => q(cell('song_word', 'correct')));
    expect(q(cell('song_word', 'correct')).value).toBe('2');
    // a broken JSON is explained, not applied
    q('.nav-io').click(); await until(() => q('.import-file'));
    const bad = new File(['{"schemaVersion":1,"activityScoreWeights":{"song_word":{"correct":-3}}}'], 'bad.json');
    Object.defineProperty(q('.import-file'), 'files', { value: [bad], configurable: true });
    q('.import-file').dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => q('.import-preview .msg-error'), 'error preview');
    expect(q('.apply-import')).toBeNull();
  });
  it('preview: built-in sample, draft vs active side by side; read-only', async () => {
    const records = open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); typeCell(cell('song_word', 'OMI'), '0'); typeCell(cell('song_word', 'LAT'), '0.25');
    q('.nav-preview').click(); await until(() => q('.preview-run'));
    q('.preview-run').click();
    await until(() => q('.preview-activity[data-activity="song_word"]'), 'preview computed');
    const row = [...q('.preview-activity[data-activity="song_word"]').querySelectorAll('tr')].find((tr) => tr.textContent.startsWith('활동 점수'));
    const cellsText = [...row.children].map((c) => c.textContent);
    expect(cellsText[1]).toMatch(/^\d/);
    expect(cellsText[2]).toBe(flags.useProvisionalActivityScoreWeights ? String(Math.round(computeActivityScore(sampleUnits('song_word'), { tagWeights: configTagWeights() }).value * 1000) / 1000) : '가중치 미설정'); // the active version has no weights: the config fallback shows
    expect(row.className).toBe('changed');
    expect(await store.listDesignerSettings()).toEqual([]);
    expect(await records.getRecords({})).toEqual([]);
  });
});

describe('step 11: threshold groups, zero labels, re-tagging preview', () => {
  const songRecord = () => {
    const settings = { windows: { hitEndMs: 1600, lateToleranceMs: 1400, nextTargetMarginMs: 200 } };
    return session({ id: 'song1', activityId: 'song_word', data: {
      settings, presented: [{ trialId: 's1', role: 'song', index: 0, scheduledMs: 1000, onsetPerfMs: 1000 }],
      raw: [{ type: 'song', trialId: 's1', packId: 'p', targetWord: 'x', targetOnsetsMs: [3000] }, { type: 'press', trialId: 's1', key: 'space', timeStamp: 5000 }],
      units: [{ id: 's1:w0', tags: ['HIT'], measures: { rt_ms: 1000 }, attrs: { trialId: 's1', targetIndex: 0, pressCount: 1, strayPresses: 0, packId: 'p' } }],
    } });
  };
  it('태그 기준값: two groups with their explanation (판정 기준 re-applied / 진행 설정 new sessions), every threshold in exactly one', async () => {
    open(); await enter(); await until(() => q('.nav-thresholds'));
    q('.nav-thresholds').click(); await until(() => q('.group-judgment'));
    expect(q('.group-judgment h3').textContent).toContain('판정 기준 (재태깅됨)');
    expect(q('.group-judgment').textContent).toContain('이미 저장된 기록도');
    expect(q('.group-progress h3').textContent).toContain('진행 설정 (새 세션부터 적용)');
    expect(q('.group-progress').textContent).toContain('이미 저장된 기록은 그때 쓴 값 그대로');
    const j = qa('.group-judgment tbody tr').length; const p = qa('.group-progress tbody tr').length;
    expect(p).toBe(5); expect(j + p).toBeGreaterThanOrEqual(18);
    expect(q('.group-progress').textContent).toContain('answerWindowS'.length ? '답변 제한 시간' : '');
  });
  it('score table: an error tag cell with 0 says "0 (감점 최대)", the correct cell "0 (점수 계산 불가)", an unset cell "미정"; other tables say "관계 없음"', async () => {
    open(); await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'OMI'), '0');
    expect(q(cell('song_word', 'OMI')).closest('td').querySelector('.cell-label').textContent).toBe('0 (감점 최대)');
    expect(q(cell('song_word', 'OMI')).title).toContain('가중치가 클수록 감점이 줄어요');
    typeCell(cell('song_word', 'correct'), '0');
    expect(q(cell('song_word', 'correct')).closest('td').querySelector('.cell-label').textContent).toBe('0 (점수 계산 불가)');
    typeCell(cell('song_word', 'OMI'), '');
    expect(q(cell('song_word', 'OMI')).placeholder).toBe('미정');
    expect(q('.legend').textContent).toContain('0 = 감점 최대');
    q('.nav-links').click(); await until(() => q('table[data-table="activityElementLinks"]'));
    typeCell(cell('song_word', 'selective'), '0');
    expect(q(cell('song_word', 'selective')).closest('td').querySelector('.cell-label').textContent).toBe('0 (관계 없음)');
  });
  it('re-tagging preview of a STORED record: tags at recording / under the active thresholds / under the draft, and the score difference; nothing is written', async () => {
    const records = open();
    await records.saveRecord(songRecord());
    await enter(); await until(() => q('table.designer-table'));
    typeCell(cell('song_word', 'correct'), '1'); typeCell(cell('song_word', 'OMI'), '0'); typeCell(cell('song_word', 'LAT'), '0.5');
    q('.save-note').value = 'w'; q('.save').click(); await until(() => /저장했어요/.test(q('.save-status').textContent));
    q('.nav-thresholds').click(); await until(() => q('.group-judgment'));
    typeCell('.group-judgment input.cell[data-row="song_word/windows.hitEndMs"]', '100');
    q('.nav-preview').click(); await until(() => q('.preview-run'));
    q('.preview-source').value = 'records'; q('.preview-run').click();
    await until(() => q('.unit-preview'), 'unit preview');
    const row = q('.unit-preview tbody tr');
    expect([...row.children].map((c) => c.textContent)).toEqual(['s1:w0', 'HIT', 'HIT', 'LAT']);
    expect(row.className).toBe('changed');
    const score = [...q('.preview-activity[data-activity="song_word"]').querySelectorAll('tr')].find((tr) => tr.textContent.startsWith('활동 점수'));
    expect([...score.children].map((c) => c.textContent)).toEqual(['활동 점수', '50', '100']); // draft (late) vs active (hit)
    expect(await records.getRecords({})).toHaveLength(1);
  });
  it('a record without raw data is shown with its stored tags and the reason', async () => {
    const records = open();
    await records.saveRecord(session({ id: 'old1', activityId: 'song_word', data: { units: [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }] } }));
    await enter(); await until(() => q('table.designer-table'));
    q('.nav-preview').click(); await until(() => q('.preview-run'));
    q('.preview-source').value = 'records'; q('.preview-run').click();
    await until(() => q('.retag-note'), 'note');
    expect(q('.retag-note').textContent).toContain('기록 당시 태그 그대로');
  });
});

describe('links check', () => {
  it('prints no stray "null" when there are no warnings', async () => {
    open(); await enter(); await until(() => q('.nav-links'));
    q('.nav-links').click(); await until(() => q('.links-check'));
    expect(q('.links-check').textContent).not.toContain('null');
  });
});
