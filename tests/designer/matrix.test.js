// 연결 행렬 보기: 토글은 표 칸 값에서 파생되고 칸 값으로만 쓴다(저장 형식 그대로). 옛 저장 버전도 그대로 열린다.
import { describe, expect, it } from 'vitest';
import { addRow, applyTable, createEmptySettings, getTable, validateSettings } from '../../src/designer/model.js';
import { parseSettingsJson, settingsToJson } from '../../src/designer/io.js';
import { tagsOf } from '../../src/designer/dictionary.js';
import { LINK, disconnectUnset, linkState, linkValue, matrixView, nextLink, resultOf, setLink, setWeight, weightLines } from '../../src/designer/matrix.js';
import preset from '../../src/config/designerPreset.json';

const ACT = 'cheongbaek_flags';
const [T1, T2] = tagsOf(ACT);
const withRow = () => addRow(createEmptySettings(), 'calcValueMaps', ACT, 'hit');
const cellOf = (s, part, col, kind = 'calcValueMaps', row = 'hit') => getTable(s, `${kind}/${ACT}/${part}`).cells[row][col];

describe('toggle states are derived from the cell values', () => {
  it('null = 미정, 0 = 끊김, number > 0 = 연결 (미정 is not 0)', () => {
    expect([null, undefined, 0, 0.5, 1].map(linkState)).toEqual([LINK.UNSET, LINK.UNSET, LINK.OFF, LINK.ON, LINK.ON]);
    expect(nextLink(LINK.UNSET)).toBe(LINK.ON); expect(nextLink(LINK.ON)).toBe(LINK.OFF); expect(nextLink(LINK.OFF)).toBe(LINK.ON);
    expect(linkValue(LINK.ON, null)).toBe(1); expect(linkValue(LINK.ON, 0.5)).toBe(0.5); expect(linkValue(LINK.OFF, 3)).toBe(0); expect(linkValue(LINK.UNSET, 3)).toBeNull();
  });
  it('a new row starts completely 미정; toggling writes ONLY that cell and round-trips', () => {
    let s = withRow();
    const m0 = matrixView(s, 'calcValueMaps', ACT); const row0 = m0.rows.find((r) => r.id === 'hit');
    expect(m0.cols.map((c) => c.id)).toContain('trial_count'); expect(Object.values(row0.cells).every((c) => c.num === LINK.UNSET && c.den === LINK.UNSET)).toBe(true);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON);
    expect(cellOf(s, 'num', T1)).toBe(1); expect(cellOf(s, 'num', T2)).toBeNull(); expect(cellOf(s, 'den', T1)).toBeNull();
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.OFF); expect(cellOf(s, 'num', T1)).toBe(0);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.UNSET); expect(cellOf(s, 'num', T1)).toBeNull(); // Shift+click
    const view = matrixView(setLink(s, 'calcValueMaps', ACT, 'hit', 'den', 'trial_count', LINK.ON), 'calcValueMaps', ACT);
    expect(view.rows[0].cells.trial_count.den).toBe(LINK.ON);
  });
  it('a typed weight keeps the cell connected; 0 disconnects; blank goes back to 미정; the document keeps the same shape', () => {
    let s = setLink(withRow(), 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON);
    s = setWeight(s, 'calcValueMaps', ACT, 'hit', 'num', T1, 0.25); expect(cellOf(s, 'num', T1)).toBe(0.25);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON); expect(cellOf(s, 'num', T1)).toBe(0.25); // turning on keeps an existing weight
    expect(Object.keys(s).sort()).toEqual(Object.keys(createEmptySettings()).sort()); // no new keys
    expect(s.calcValueMaps[ACT].hit.num).toEqual({ [T1]: 0.25 });
  });
  it('an example mark goes away when the toggle changes the number', () => {
    let s = withRow(); s = applyTable(s, 'calcValueMaps/' + ACT + '/num', { cells: { hit: { [T1]: 0.5 } }, marks: { hit: { [T1]: true } } });
    expect(getTable(s, `calcValueMaps/${ACT}/num`).marks.hit?.[T1]).toBe(true);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.OFF);
    expect(getTable(s, `calcValueMaps/${ACT}/num`).marks.hit?.[T1]).toBeUndefined();
  });
});

describe('weight lines: only connected cells; a single connection is used as is', () => {
  it('lists connected cells of numerator and denominator on separate lines', () => {
    let s = withRow();
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON); s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T2, LINK.ON);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'den', 'trial_count', LINK.ON);
    const w = weightLines(s, 'calcValueMaps', ACT, 'hit');
    expect(w.num.map((x) => x.col)).toEqual([T1, T2]); expect(w.den.map((x) => x.col)).toEqual(['trial_count']); expect(w.passThrough).toBe(false);
    expect(w.numUnset).toBeGreaterThan(0); // the rest of the row is still 미정
  });
  it('one numerator item and no denominator = pass-through (no input); with ○ cells elsewhere', () => {
    let s = setLink(withRow(), 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T2, LINK.OFF);
    const w = weightLines(s, 'calcValueMaps', ACT, 'hit');
    expect(w.passThrough).toBe(true); expect(w.num).toEqual([{ col: T1, weight: 1 }]); expect(w.den).toEqual([]);
  });
  it('a row without any connected cell has no weight line (empty)', () => {
    expect(weightLines(withRow(), 'calcValueMaps', ACT, 'hit').empty).toBe(true);
  });
  it('unit_ratio rows show the tag set and condition instead of weights', () => {
    const s = parseSettingsJson(JSON.stringify(preset)).settings;
    const w = weightLines(s, 'calcValueMaps', ACT, 'acc');
    expect(w.mode).toBe('unit_ratio'); expect(w.numTags).toEqual(['COR', 'CRJ']); expect(w.numMode).toBe('any'); expect(w.denMode).toBe('all');
    expect(weightLines(s, 'calcValueMaps', ACT, 'rt_mean_ms')).toMatchObject({ mode: 'aggregate', fn: 'mean' });
  });
});

describe('result line recomputes from the draft', () => {
  it('미정 row = 가중치 미설정 (unset), then a complete single connection gives a number; changing the weight changes the result', () => {
    let s = withRow();
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON);
    expect(resultOf(s, 'calcValueMaps', ACT, 'hit')).toMatchObject({ status: 'unset' }); // other cells still 미정: not calculated, and not 0
    s = disconnectUnset(s, 'calcValueMaps', ACT, 'hit');
    expect(cellOf(s, 'num', T2)).toBe(0); expect(cellOf(s, 'den', 'trial_count')).toBeNull(); // the denominator is not touched when unused
    const r1 = resultOf(s, 'calcValueMaps', ACT, 'hit'); expect(r1.status).toBe('ok');
    const units = [{ id: 'a', tags: [T1] }, { id: 'b', tags: [T1] }, { id: 'c', tags: [T2] }];
    expect(resultOf(s, 'calcValueMaps', ACT, 'hit', units).value).toBe(2); // count of T1 as is
    s = setWeight(s, 'calcValueMaps', ACT, 'hit', 'num', T1, 3); // a single connection is used as is: its weight does not matter
    expect(resultOf(s, 'calcValueMaps', ACT, 'hit', units).value).toBe(2);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', T2, LINK.ON); // two items, no denominator: input weights as they are (3 x 2 + 1 x 1)
    expect(resultOf(s, 'calcValueMaps', ACT, 'hit', units).value).toBe(7);
    s = setWeight(s, 'calcValueMaps', ACT, 'hit', 'num', T2, 2); expect(resultOf(s, 'calcValueMaps', ACT, 'hit', units).value).toBe(8);
    s = setLink(s, 'calcValueMaps', ACT, 'hit', 'den', 'trial_count', LINK.ON); s = disconnectUnset(s, 'calcValueMaps', ACT, 'hit');
    // with a denominator the numerator weights (3, 2) are folded to sum 1 by the existing scoring: (0.6 x 2 + 0.4 x 1) / 3
    expect(resultOf(s, 'calcValueMaps', ACT, 'hit', units).value).toBeCloseTo((0.6 * 2 + 0.4 * 1) / 3, 6);
  });
  it('element matrix: time values are locked for the other elements; the element result follows the link gate', () => {
    const s = parseSettingsJson(JSON.stringify(preset)).settings;
    const m = matrixView(s, 'elementMaps', ACT);
    const rt = m.cols.find((c) => c.id === 'rt_mean_ms'); expect(rt.time).toBe(true);
    expect(m.rows.find((r) => r.id === 'sustained').cells.rt_mean_ms.locked).toMatch(/정보처리속도에만/);
    expect(m.rows.find((r) => r.id === 'processing_speed').cells.acc.locked).toBeTruthy();
    expect(m.rows.find((r) => r.id === 'sustained').cells.no_omit.num).toBe(LINK.ON);
    expect(resultOf(s, 'elementMaps', ACT, 'sustained').status).toBe('ok');
    const cut = applyTable(s, 'activityElementLinks', { cells: { [ACT]: { sustained: 0 } } });
    expect(resultOf(cut, 'elementMaps', ACT, 'sustained')).toMatchObject({ status: 'unset', reason: 'no_relation' });
  });
});

describe('old saved settings still load', () => {
  // an old version: no kind / numMode / fn / exampleCells / personalization / resultVisibility / report keys at all
  const OLD = { schemaVersion: 1, settingsVersion: 4, savedAt: '2026-10-01T00:00:00.000Z', note: '옛 저장본',
    activityScoreWeights: {}, calcValueMaps: { [ACT]: { hit: { type: 'count', num: { [tagsOf(ACT)[0]]: 1, [tagsOf(ACT)[1]]: 0 }, den: {} } } },
    indicatorMaps: {}, elementMaps: { [ACT]: { sustained: { num: { hit: 1 }, den: {} } } }, activityElementLinks: { [ACT]: { sustained: 0.5 } }, tagThresholds: {} };
  it('parses, validates without errors, opens as a matrix and calculates', () => {
    const r = parseSettingsJson(JSON.stringify(OLD)); expect(r.errors ?? []).toEqual([]);
    const s = r.settings ?? r.doc ?? r;
    expect(validateSettings(s).errors).toEqual([]);
    const m = matrixView(s, 'calcValueMaps', ACT); const row = m.rows.find((x) => x.id === 'hit');
    expect(row.mode).toBe('map'); expect(row.cells[tagsOf(ACT)[0]].num).toBe(LINK.ON); expect(row.cells[tagsOf(ACT)[1]].num).toBe(LINK.OFF); expect(row.cells[tagsOf(ACT)[2]].num).toBe(LINK.UNSET);
    expect(matrixView(s, 'elementMaps', ACT).rows.find((x) => x.id === 'sustained').cells.hit.num).toBe(LINK.ON);
    expect(weightLines(s, 'calcValueMaps', ACT, 'hit').num).toEqual([{ col: tagsOf(ACT)[0], weight: 1 }]);
  });
  it('toggling an old document keeps every old key and adds none (the saving format does not change)', () => {
    const s = parseSettingsJson(JSON.stringify(OLD)).settings;
    const next = setLink(s, 'calcValueMaps', ACT, 'hit', 'num', tagsOf(ACT)[2], LINK.ON);
    expect(Object.keys(next).sort()).toEqual(Object.keys(s).sort());
    expect(JSON.parse(settingsToJson(next)).calcValueMaps[ACT].hit.num).toEqual({ [tagsOf(ACT)[0]]: 1, [tagsOf(ACT)[1]]: 0, [tagsOf(ACT)[2]]: 1 });
  });
});
