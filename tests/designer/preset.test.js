import { describe, it, expect } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { parseSettingsJson } from '../../src/designer/io.js';
import { validateSettings, linksReport } from '../../src/designer/model.js';
import { exampleCount, hasExample } from '../../src/designer/example.js';
import { evaluateWithSettings } from '../../src/designer/evaluate.js';
import { allocateDay } from '../../src/designer/allocation.js';
import { loadPreset, seedDesignerFromPreset } from '../../src/designer/seed.js';
import { createMemoryDesignerStore } from '../../src/storage/index.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { buildResultCards } from '../../src/flow/resultCards.js';
import { session } from '../counselor/data.test.js';
import { ACTIVITY_IDS, TAG_DICTIONARY } from '../../src/designer/dictionary.js';

const loaded = () => { const r = parseSettingsJson(JSON.stringify(preset)); return r.settings ?? r.doc ?? r; };
describe('shipped example preset', () => {
  it('loads through the normal import without errors', () => {
    const r = parseSettingsJson(JSON.stringify(preset));
    expect(r.errors ?? []).toEqual([]);
    const s = loaded();
    expect(validateSettings(s).errors ?? []).toEqual([]);
    expect(exampleCount(s)).toBeGreaterThan(0);
  });
  it('link rows sum to 1', () => {
    const s = loaded();
    for (const a of ACTIVITY_IDS) { const sum = Object.values(s.activityElementLinks[a]).reduce((x, y) => x + y, 0); expect(Math.round(sum * 100) / 100).toBe(1); }
    expect(linksReport(s)).toBeTruthy();
  });
  it('every number is marked as an example', () => {
    const s = loaded();
    expect(hasExample(s, null, 'any')).toBe(true);
    for (const a of ACTIVITY_IDS) expect(hasExample(s, a, 'score')).toBe(true);
  });
  it('a hand-made record scores for each activity', () => {
    const s = loaded();
    for (const a of ACTIVITY_IDS) {
      const d = TAG_DICTIONARY[a];
      const units = [{ id: 'a', tags: [d.correct[0]], measures: { rt_ms: 500 }, attrs: {} }, { id: 'b', tags: [d.errors.find((t) => t === 'LAT' || t === 'OMI' || t === 'WRG')], measures: { rt_ms: 900 }, attrs: {} }];
      const r = evaluateWithSettings(s, a, units, {});
      expect(r.activityScore.status).toBe('ok');
    }
  });
  it('allocation example: day plan follows daySchedule; every activity is in the 7 days before each allocation day plus that day', () => {
    const s = loaded();
    const el = { selective: { value: 52, type: 'rate' }, inhibition: { value: 60, type: 'rate' }, working_memory: { value: 66, type: 'rate' }, sustained: { value: 70, type: 'rate' }, switching: { value: 81, type: 'rate' } };
    const act = { voice_reaction: 78, song_word: 64, instruction_key: 70, cheongbaek_flags: 58, shape_direction_switch: 85, recall_answer: 60, listening_in_noise: 45, dictation: 72 };
    const history = []; const plan = {}; const d0 = Date.UTC(2026, 0, 1);
    for (let day = 1; day <= 14; day += 1) {
      const date = new Date(d0 + (day - 1) * 864e5).toISOString().slice(0, 10);
      const out = allocateDay(s.personalization, s.activityElementLinks, el, act, history, date, { defaults: { activitiesPerDay: 3, minutes: () => 5 }, settingsVersion: 1 });
      plan[day] = out.activities.map((x) => x.id ?? x);
      history.push({ date, activities: out.activities });
    }
    expect(plan[1]).toHaveLength(8); expect(plan[14]).toHaveLength(8);
    for (let d = 2; d <= 13; d += 1) expect(plan[d]).toHaveLength(3);
    for (let d = 7; d <= 13; d += 1) { const seen = new Set(); for (let k = Math.max(1, d - 7); k <= d; k += 1) plan[k].forEach((i) => seen.add(i)); expect([...seen].sort()).toEqual([...ACTIVITY_IDS].sort()); }
  });
  it('loadPreset: no errors; only two link-design warnings', () => {
    const { settings, errors, warnings } = loadPreset(preset);
    expect(errors).toEqual([]);
    expect(warnings ?? []).toEqual([]);
    // the two design warnings below come from the given link numbers themselves (nothing is rejected)
    expect(validateSettings(settings).warnings).toEqual([expect.stringContaining('listening_in_noise: 0.4 이상인 요소가 하나도 없어요'), expect.stringContaining('switching: 활동 하나에만 연결돼 있어요')]);
  });
  it('a fresh profile seeds version 1 and the result card says 예시 가중치로 계산됨 (designer settings win over the provisional demo weights)', async () => {
    const store = createMemoryDesignerStore();
    expect(await seedDesignerFromPreset(store, preset)).toMatchObject({ seeded: true });
    const doc = await store.getActiveDesignerSettings();
    expect(doc.settingsVersion).toBe(1);
    setActiveDesigner(doc);
    try {
      const rec = session({ id: 'v1', activityId: 'voice_reaction', data: { units: [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }, { id: 'b', tags: ['LAT'], measures: {}, attrs: {} }] } });
      const [card] = buildResultCards([{ activityId: 'voice_reaction', name: 'x', status: 'completed', sessionId: 's1' }], new Map([['s1', { ...rec, sessionId: 's1' }]]), { useProvisional: true });
      expect(JSON.stringify(card)).toContain('예시 가중치로 계산됨');
      expect(JSON.stringify(card)).not.toContain('가중치 미설정');
    } finally { setActiveDesigner(null); }
  });
  it('the full preset: every listed value / indicator / element gives the hand-calculated number on a hand-made record per activity', () => {
    const s = loaded();
    const u = (id, tags, rt) => ({ id, tags, measures: rt === undefined ? {} : { rt_ms: rt }, attrs: {} });
    // [activity, units, values, elements (incl. processing_speed in ms)]
    const cases = [
      ['voice_reaction', [u(1, ['HIT'], 400), u(2, ['HIT'], 600), u(3, ['LAT', 'WRG'], 1000), u(4, ['OMI', 'MUL']), u(5, ['CRJ']), u(6, ['CRJ']), u(7, ['COM']), u(8, ['WRG'], 800)],
        { hit_acc: 2 / 5, no_omit: 4 / 5, crj_acc: 2 / 3, rt_mean_ms: 700 }, { sustained: 0.6 * 0.8 + 0.4 * 0.4, inhibition: 2 / 3, working_memory: 2 / 5, processing_speed: 700 }],
      ['song_word', [u(1, ['HIT'], 500), u(2, ['HIT'], 700), u(3, ['LAT'], 1200), u(4, ['OMI']), u(5, ['OMI', 'MUL'])],
        { hit_rate: 2 / 5, no_omit: 3 / 5, rt_mean_ms: 800 }, { sustained: 0.6 * 0.6 + 0.4 * 0.4, processing_speed: 800 }],
      ['instruction_key', [u(1, ['COR'], 500), u(2, ['CRJ']), u(3, ['CRJ']), u(4, ['COM']), u(5, ['WRG', 'LAT'], 900), u(6, ['SHT', 'INS']), u(7, ['COR'], 700)],
        { acc: 4 / 7, crj_acc: 2 / 3, rt_mean_ms: 700 }, { inhibition: 2 / 3, working_memory: 4 / 7, processing_speed: 700 }],
      ['cheongbaek_flags', [u(1, ['COR'], 600), u(2, ['CRJ']), u(3, ['OMI']), u(4, ['COM', 'FLG']), u(5, ['LAT', 'ORD'], 1200), u(6, ['COR'], 800), u(7, ['SHT', 'DIR'])],
        { acc: 3 / 7, no_omit: 6 / 7, crj_acc: 1 / 2, rt_mean_ms: 2600 / 3 }, { sustained: 6 / 7, inhibition: 1 / 2, working_memory: 3 / 7, processing_speed: 2600 / 3 }],
      ['shape_direction_switch', [u(1, ['COR'], 500), u(2, ['COR'], 700), u(3, ['SWF', 'LAT'], 1100), u(4, ['RMF']), u(5, ['OMI']), u(6, ['COR'], 600), u(7, ['WRG', 'SWF'], 900), u(8, ['ANT:PREP'])],
        { acc: 3 / 8, no_omit: 7 / 8, no_swf: 6 / 8, no_rmf: 7 / 8, rt_mean_ms: 760 }, { switching: 0.6 * 0.75 + 0.4 * 0.375, sustained: 7 / 8, working_memory: 7 / 8, processing_speed: 760 }],
      ['recall_answer', [u(1, ['COR'], 1500), u(2, ['WRG']), u(3, ['COR'], 2500), u(4, ['OMI', 'INP'])],
        { acc: 0.5, rt_mean_ms: 2000 }, { working_memory: 0.5, processing_speed: 2000 }],
      ['listening_in_noise', [u(1, ['COR'], 1000), u(2, ['WRG']), u(3, ['NRS']), u(4, ['COR'], 2000), u(5, ['COR'], 3000)],
        { acc: 3 / 5, rt_mean_ms: 2000 }, { selective: 3 / 5, processing_speed: 2000 }],
      ['dictation', [u(1, ['COR'], 700), u(2, ['WRG', 'ORD']), u(3, ['OMI']), u(4, ['COR'], 900), u(5, ['COR'], 800)],
        { acc: 3 / 5, no_omit: 4 / 5, rt_mean_ms: 800 }, { sustained: 4 / 5, working_memory: 3 / 5, processing_speed: 800 }],
    ];
    for (const [a, units, values, elements] of cases) {
      const r = evaluateWithSettings(s, a, units, {});
      expect(Object.keys(s.calcValueMaps[a]).sort()).toEqual(Object.keys(values).sort());
      for (const [id, v] of Object.entries(values)) { expect(r.values[id].status, `${a}.${id}`).toBe('ok'); expect(r.values[id].value, `${a}.${id}`).toBeCloseTo(v, 9); expect(r.indicators[id].value, `${a} indicator ${id}`).toBeCloseTo(v, 9); }
      for (const [e, v] of Object.entries(elements)) { expect(r.elements[e].status, `${a}.${e}`).toBe('ok'); expect(r.elements[e].value, `${a}.${e}`).toBeCloseTo(v, 9); }
      expect(r.activityScore.status, a).toBe('ok');
      expect(Object.keys(s.indicatorMaps[a]).sort()).toEqual(Object.keys(values).sort());
    }
  });
  it('indicator names and the calculated-value definitions of the example preset', () => {
    const s = loaded();
    const names = { hit_acc: '목표 반응 정확도', no_omit: '누락 없음 비율', crj_acc: '올바른 기각 비율', acc: '정확도', hit_rate: '적중률', no_swf: '전환 실패 없음 비율', no_rmf: '규칙 유지 실패 없음 비율', rt_mean_ms: '평균 반응시간(ms)' };
    for (const a of ACTIVITY_IDS) {
      for (const [id, row] of Object.entries(s.indicatorMaps[a])) { expect(row.label).toBe(names[id]); expect(row.num[id]).toBe(1); }
      expect(s.calcValueMaps[a].rt_mean_ms).toMatchObject({ kind: 'aggregate', fn: 'mean', type: 'time_ms' });
      expect(s.elementMaps[a].processing_speed.num.rt_mean_ms).toBe(1);
      for (const e of ['selective', 'sustained', 'switching', 'inhibition', 'working_memory']) for (const [id, w] of Object.entries(s.elementMaps[a][e]?.num ?? {})) if (id === 'rt_mean_ms') expect(w).toBe(0);
    }
    expect(s.calcValueMaps.voice_reaction.hit_acc).toMatchObject({ kind: 'unit_ratio', numMode: 'any', denMode: 'any', num: { HIT: 1 }, den: { HIT: 1, OMI: 1, WRG: 1, LAT: 1 } });
    expect(s.calcValueMaps.cheongbaek_flags.no_omit).toMatchObject({ numMode: 'none', denMode: 'all', num: { OMI: 1 } });
    expect(Object.values(s.tagThresholds ?? {}).flatMap((o) => Object.values(o)).filter((v) => typeof v === 'number')).toEqual([]); // all 18 UNSET
  });
});
