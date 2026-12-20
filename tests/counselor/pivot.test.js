// @vitest-environment jsdom
// The reaction-time pivot (SYNTHETIC facts) and its panel.
import { describe, expect, it } from 'vitest';
import { buildFacts, fmtCell, pivot } from '../../src/counselor/frame/pivot.js';
import { createPivotPanel } from '../../src/counselor/frame/pivotPanel.js';
import { chartWithTable } from '../../src/counselor/frame/screens.js';

const f = (activity, day, rt, extra = {}) => ({ activity, day, week: 1, block: null, order: 1, rt, ...extra });
const FACTS = [f('a', 'd1', 100), f('a', 'd1', 300), f('a', 'd2', 500), f('b', 'd1', 1000, { order: 2 }), f('b', 'd2', 2000, { week: 2, order: 2 })];
const LINKS = { voice_reaction: { 선택적: 1 } };

describe('pivot grouping and measures', () => {
  it('rows x columns with median / mean / count; missing combinations are null with 기록 없음 (never 0)', () => {
    const r = pivot({ facts: [f('voice_reaction', 'd1', 100), f('voice_reaction', 'd1', 300), f('voice_reaction', 'd2', 500), f('song_word', 'd1', 1000)], row: 'day', col: 'activity', measure: 'median' });
    expect(r.rows.map((x) => x.key)).toEqual(['d1', 'd2']); expect(r.cols.map((c) => c.key)).toEqual(['voice_reaction', 'song_word']);
    expect(r.values).toEqual([[200, 1000], [500, null]]); expect(r.notes[1][1]).toBe('기록 없음');
    expect(pivot({ facts: FACTS, row: 'day', measure: 'mean' }).values).toEqual([[(100 + 300 + 1000) / 3], [(500 + 2000) / 2]]);
    expect(pivot({ facts: FACTS, row: 'activity', measure: 'count' }).values).toEqual([[3], [2]]);
  });
  it('week / order / block dimensions: ordered numerically, block 없음 kept apart and named, no column = 전체', () => {
    const r = pivot({ facts: FACTS, row: 'order', measure: 'count' }); expect(r.rows.map((x) => x.label)).toEqual(['1번째 활동', '2번째 활동']); expect(r.cols[0].label).toBe('전체');
    expect(pivot({ facts: FACTS, row: 'week', measure: 'count' }).rows.map((x) => x.label)).toEqual(['1주차', '2주차']);
    const b = pivot({ facts: [f('a', 'd', 1, { block: 2 }), f('a', 'd', 2, { block: 10 }), f('a', 'd', 3)], row: 'block', measure: 'count' });
    expect(b.rows.map((x) => x.label)).toEqual(['블록 2', '블록 10', '블록 번호 없음']);
  });
  it('row and column must differ; unknown measure throws; no facts -> no rows', () => {
    expect(() => pivot({ facts: FACTS, row: 'day', col: 'day', measure: 'mean' })).toThrow(); expect(() => pivot({ facts: FACTS, row: 'day', measure: 'x' })).toThrow();
    expect(pivot({ facts: [], row: 'day', measure: 'median' }).rows).toEqual([]); expect(fmtCell(null, 'mean')).toBeNull(); expect(fmtCell(12.4, 'mean')).toBe('12');
  });
});

describe('pivot by element (weights from the activity->element links)', () => {
  const facts = [f('voice_reaction', 'd1', 400), f('song_word', 'd1', 1000), f('song_word', 'd2', 800), f('dictation', 'd1', 5000)];
  const links = { voice_reaction: { selective: null }, };
  it('weighted mean of the activities\' own cells; only activities with a weight > 0 count; elements with no weight are 가중치 미설정', () => {
    const L = { voice_reaction: { '청각적 선택적 주의력': 1 }, song_word: { '청각적 선택적 주의력': 0.5 }, dictation: { '청각적 선택적 주의력': 0 } };
    // element ids are the MAIN ids of designer/allocation; look them up instead of hard-coding
    return import('../../src/designer/allocation.js').then(({ MAIN_ELEMENT_IDS }) => {
      const e0 = MAIN_ELEMENT_IDS[0]; const e1 = MAIN_ELEMENT_IDS[1];
      const links2 = { voice_reaction: { [e0]: 1 }, song_word: { [e0]: 0.5, [e1]: null }, dictation: { [e0]: 0 } };
      const r = pivot({ facts, row: 'day', col: 'element', measure: 'mean', links: links2 });
      const j = r.cols.findIndex((c) => c.key === e0); const k = r.cols.findIndex((c) => c.key === e1);
      expect(r.values[0][j]).toBeCloseTo((1 * 400 + 0.5 * 1000) / 1.5); // day d1: voice 400 (w1), song 1000 (w.5); dictation w 0 is left out
      expect(r.values[1][j]).toBe(800); // d2: only song_word has a value
      expect(r.values[0][k]).toBeNull(); expect(r.notes[0][k]).toBe('가중치 미설정'); expect(r.unset).toBe(false); expect(r.method).toContain('가중평균');
      expect(pivot({ facts, row: 'element', col: 'day', measure: 'count', links: links2 }).values[0]).toEqual([2, 1]); // count = trials of the connected activities
    });
  });
  it('no weights at all -> unset (nothing to draw), whatever the data', () => {
    expect(pivot({ facts, row: 'day', col: 'element', measure: 'median', links: null }).unset).toBe(true);
    expect(pivot({ facts, row: 'element', measure: 'median', links }).unset).toBe(true);
    expect(pivot({ facts, row: 'element', measure: 'median', links: {} }).values.flat().every((v) => v === null)).toBe(true);
  });
});

describe('buildFacts and the panel', () => {
  const u = (rt) => ({ tags: ['COR'], measures: { rt_ms: rt }, attrs: { block: 1 } });
  const g = (day, evals) => ({ day, evals });
  const ev = (activityId, order, units) => ({ record: { activityId, data: { flow: { order } } }, counted: units });
  it('one fact per counted trial with a reaction time; week = 7-day bucket from the first day; order from the flow', () => {
    const facts = buildFacts([g('2026-12-01', [ev('a', 1, [u(100), { tags: [], measures: {}, attrs: {} }])]), g('2026-12-09', [ev('b', 2, [u(300)])])]);
    expect(facts).toEqual([{ activity: 'a', day: '2026-12-01', week: 1, block: 1, order: 1, rt: 100 }, { activity: 'b', day: '2026-12-09', week: 2, block: 1, order: 2, rt: 300 }]);
  });
  it('panel: selects redraw into bars or lines; unset links show 가중치 미설정 and no svg; the table sits behind 표로 보기', () => {
    const groups = [g('2026-12-01', [ev('song_word', 1, [u(100), u(300)])]), g('2026-12-02', [ev('song_word', 1, [u(500)])])];
    const ui = {}; let n = 0;
    const mk = (links) => createPivotPanel({ egroups: groups, links, ui, chartWithTable, redraw: () => { n += 1; } });
    const el = mk(null)({ kind: 'k', title: 'T', defaults: { row: 'activity', col: 'none', measure: 'median' } });
    expect(el.querySelector('svg.chart-grouped')).toBeTruthy(); expect(el.querySelector('table.chart-table')).toBeTruthy(); expect(el.querySelector('.pivot-view').value).toBe('bars');
    const sel = el.querySelector('.pivot-measure'); sel.value = 'count'; sel.dispatchEvent(new Event('change')); expect(n).toBe(1); expect(ui.pivot.k.measure).toBe('count');
    ui.pivot.k.row = 'day'; ui.pivot.k.view = 'lines';
    expect(mk(null)({ kind: 'k', title: 'T', defaults: {} }).querySelector('svg.chart-trend')).toBeTruthy();
    ui.pivot.k = { row: 'day', col: 'element', measure: 'median', view: 'lines' };
    const un = mk(null)({ kind: 'k', title: 'T', defaults: {} }); expect(un.textContent).toContain('가중치 미설정'); expect(un.querySelector('svg')).toBeNull();
    expect(un.textContent).not.toContain('판정');
  });
});
