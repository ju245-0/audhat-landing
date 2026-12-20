// Phase R2: what a participant may see. Synthetic records only; scores computed from raw units with the example preset.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import designerPreset from '../../src/config/designerPreset.json';
import { loadPreset } from '../../src/designer/seed.js';
import { parseSettingsJson } from '../../src/designer/io.js';
import { validateSettings } from '../../src/designer/model.js';
import { mergeById } from '../../src/results/mergeRecords.js';
import { completedDays, getVisibleResults, getVisibleTrend, todayUnfinished } from '../../src/results/visibleResults.js';
import { VISIBILITY_DEFAULTS, resultVisibilityOf, validateResultVisibility, visibilityFor } from '../../src/results/visibility.js';

const preset = loadPreset(designerPreset).settings;
const unit = (id, tags, rt) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] } });
const day = (id, date, status = 'completed') => ({ id, userId: 'S-0001', activityId: 'daily_flow', kind: 'flow', mode: 'regular', recordedAt: `${date}T00:30:00.000Z`,
  data: { status, startedAt: `${date}T00:00:00.000Z`, day: date, plan: [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', sessionId: `${id}-s1` }, { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'completed', sessionId: `${id}-s2` }] } });
const sess = (dayId, date, activityId, n, units) => ({ id: `${dayId}-${n}`, userId: 'S-0001', activityId, sessionId: `${dayId}-s${n}`, kind: 'session', mode: 'regular', recordedAt: `${date}T00:10:00.000Z`, partial: false,
  data: { status: 'completed', flow: { dailySessionId: dayId, order: n }, units, raw: [], presented: [], settings: {} } });
const dayRecords = (dayId, date) => [day(dayId, date), sess(dayId, date, 'cheongbaek_flags', 1, [unit('a:1', ['COR'], 500), unit('a:2', ['OMI'], null), unit('a:3', ['COR'], 700)]), sess(dayId, date, 'dictation', 2, [unit('b:1', ['COR'], 1200), unit('b:2', ['COR'], 1800)])];
const withVis = (v) => ({ ...preset, resultVisibility: v });
const ALL = { activityScores: true, elementScores: true, processingSpeedMs: true, trend: true };

describe('the flags', () => {
  it('defaults: activity scores and the trend; a document block overrides key by key; modes other than regular always show activity scores', () => {
    expect(VISIBILITY_DEFAULTS).toEqual({ activityScores: true, elementScores: false, processingSpeedMs: false, trend: true });
    expect(resultVisibilityOf(null)).toEqual(VISIBILITY_DEFAULTS);
    expect(resultVisibilityOf({ resultVisibility: { elementScores: true, trend: 'yes' } })).toEqual({ activityScores: true, elementScores: true, processingSpeedMs: false, trend: true });
    expect(visibilityFor('check', { resultVisibility: { activityScores: false } }).activityScores).toBe(true);
    expect(visibilityFor('regular', { resultVisibility: { activityScores: false } }).activityScores).toBe(false);
  });
  it('the schema: validation, parse (JSON import) and the preset carry the block', () => {
    expect(validateResultVisibility({ trend: 1 })).toHaveLength(1); expect(validateResultVisibility({ nope: true })).toHaveLength(1); expect(validateResultVisibility(undefined)).toEqual([]);
    expect(validateSettings({ ...preset, resultVisibility: { trend: 'x' } }).errors.join()).toMatch(/resultVisibility/);
    expect(parseSettingsJson(JSON.stringify({ ...preset, resultVisibility: [] })).errors.join()).toMatch(/resultVisibility/);
    expect(preset.resultVisibility).toEqual(VISIBILITY_DEFAULTS);
  });
});

describe('getVisibleResults', () => {
  it('a day that is not completed (in progress, aborted, interrupted): nothing at all, whatever the flags say', () => {
    for (const status of ['in_progress', 'aborted', 'interrupted', 'failed']) {
      const recs = dayRecords('D1', '2026-11-20'); recs[0] = day('D1', '2026-11-20', status);
      const r = getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis(ALL) });
      expect(r).toEqual({ complete: false, message: '오늘 활동을 모두 마치면 볼 수 있어요' });
    }
    expect(getVisibleResults({ dayRecord: null, records: [], settings: null }).complete).toBe(false);
  });
  it('each flag combination shows exactly its sections (a switched-off section is ABSENT, not a placeholder)', () => {
    const recs = dayRecords('D1', '2026-11-20');
    const sections = (v) => Object.keys(getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis(v) }).sections).sort();
    for (const a of [false, true]) for (const e of [false, true]) for (const p of [false, true]) {
      const expected = [...(a ? ['activityScores'] : []), ...(e ? ['elementScores'] : []), ...(p ? ['processingSpeed'] : [])].sort();
      expect(sections({ activityScores: a, elementScores: e, processingSpeedMs: p, trend: false })).toEqual(expected);
    }
    const none = getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: false }) });
    expect(none.hasAny).toBe(false); expect(JSON.stringify(none)).not.toMatch(/\d{2,}\s?점|"value":\s*\d/);
  });
  it('processing speed is its own block: ms values never appear in the activity or element sections', () => {
    const recs = dayRecords('D1', '2026-11-20');
    const r = getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis(ALL) });
    expect(r.sections.processingSpeed.overall).toMatchObject({ mean: 600, n: 2 }); // exact activities only
    expect(r.sections.processingSpeed.activities.find((a) => a.activityId === 'dictation').approx).toBe(true);
    expect(Object.keys(r.sections.elementScores.items[0])).not.toContain('ms');
    expect(r.sections.elementScores.items.map((i) => i.element)).not.toContain('processing_speed');
    expect(r.sections.activityScores.cards.every((c) => !/ms/.test(c.text))).toBe(true);
  });
  it('activity scores come from the raw units with the settings given; the footnote carries the version and the example flag', () => {
    const recs = dayRecords('D1', '2026-11-20');
    const r = getVisibleResults({ dayRecord: recs[0], records: recs, settings: { ...withVis(ALL), settingsVersion: 3 } });
    expect(r.sections.activityScores.cards.find((c) => c.activityId === 'cheongbaek_flags').status).toBe('ok');
    expect(r.footnote).toMatchObject({ settingsVersion: 3, example: true, exampleNote: '예시 가중치로 계산됨' });
    const plain = getVisibleResults({ dayRecord: recs[0], records: recs, settings: null });
    expect(plain.footnote).toMatchObject({ settingsVersion: null, example: false });
  });
  it('another day\'s sessions are not mixed in', () => {
    const recs = [...dayRecords('D1', '2026-11-20'), ...dayRecords('D2', '2026-11-21')];
    const r = getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis({ ...ALL }) });
    expect(r.sections.processingSpeed.overall.n).toBe(2);
  });
});

describe('days, today and the trend', () => {
  const recs = [...dayRecords('D1', '2026-11-19'), ...dayRecords('D2', '2026-11-20'), day('D3', '2026-11-21', 'in_progress')];
  it('only completed regular days are listed, newest first; today without a completed day is "unfinished"', () => {
    expect(completedDays(recs).map((d) => d.day)).toEqual(['2026-11-20', '2026-11-19']);
    expect(todayUnfinished(recs, '2026-11-21')).toBe(true); expect(todayUnfinished(recs, '2026-11-20')).toBe(false);
  });
  it('the trend exists only when it is switched on, and only for the kinds that are visible; speed is a separate series', () => {
    expect(getVisibleTrend({ records: recs, settings: withVis({ ...ALL, trend: false }) })).toBeNull();
    const t = getVisibleTrend({ records: recs, settings: withVis(ALL) });
    expect(t.days).toEqual(['2026-11-19', '2026-11-20']);
    expect(Object.keys(t.series).sort()).toEqual(['activityScores', 'elementScores', 'processingSpeed']);
    expect(t.series.processingSpeed[0].points.map((p) => p.value)).toEqual([600, 600]);
    expect(Object.keys(getVisibleTrend({ records: recs, settings: withVis({ activityScores: true, elementScores: false, processingSpeedMs: false, trend: true }) }).series)).toEqual(['activityScores']);
    expect(getVisibleTrend({ records: recs, settings: withVis({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: true }) })).toBeNull();
    expect(getVisibleTrend({ records: [], settings: withVis(ALL) })).toBeNull();
  });
});

describe('merging and purity', () => {
  it('the server copy wins on the same id; offline (empty server list) leaves the local ones', () => {
    const merged = mergeById([{ id: 'a', v: 'local' }, { id: 'b', v: 'local' }], [{ id: 'a', v: 'server' }, { id: 'c', v: 'server' }]);
    expect(Object.fromEntries(merged.map((r) => [r.id, r.v]))).toEqual({ a: 'server', b: 'local', c: 'server' });
    expect(mergeById([{ id: 'a' }], [])).toEqual([{ id: 'a' }]);
  });
  it('no loginId and no storage / network in the result modules', () => {
    const recs = dayRecords('D1', '2026-11-20');
    expect(JSON.stringify(getVisibleResults({ dayRecord: recs[0], records: recs, settings: withVis(ALL) }))).not.toMatch(/loginId/);
    for (const f of ['visibleResults', 'visibility', 'mergeRecords']) {
      const src = readFileSync(`src/results/${f}.js`, 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      expect(src, f).not.toMatch(/localStorage|indexedDB|\bfetch\s*\(|Date\.now\(|new Date\(\)/);
    }
  });
});
