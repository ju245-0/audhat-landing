// 활동 점수 탭 모델: 코드의 묶음(정답 / 오류 / 보조), 묶음 상태, 태그 조합별 계산, 예시 자료 점수. 점수 식은 그대로(computeActivityScore).
import { describe, expect, it } from 'vitest';
import { applyTable, createEmptySettings } from '../../src/designer/model.js';
import { TAG_DICTIONARY } from '../../src/designer/dictionary.js';
import { combinationRows, exampleScore, scoreTabView } from '../../src/designer/scoreTab.js';

const ACT = 'cheongbaek_flags';
const withWeights = (cells) => applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { [ACT]: cells } });

describe('groups as the scoring reads them', () => {
  it('정답 / 오류 / 보조 are exactly the dictionary tags of the activity', () => {
    const v = scoreTabView(createEmptySettings(), ACT);
    expect(v.correct.tags).toEqual(TAG_DICTIONARY[ACT].correct); expect(v.errors.rows.map((r) => r.tag)).toEqual(TAG_DICTIONARY[ACT].errors); expect(v.aux.tags.map((t) => t.tag)).toEqual(TAG_DICTIONARY[ACT].aux);
    expect(v.correct.value).toBeNull(); expect(v.errors.rows.every((r) => r.band === 'unset')).toBe(true); // a new settings document: everything 미정
  });
  it('each error tag lands in a band: full (= correct), partial, zero (감점 최대), unset, invalid (> correct)', () => {
    const v = scoreTabView(withWeights({ correct: 1, OMI: 0, COM: 0.5, LAT: 1, FLG: 2 }), ACT);
    const band = Object.fromEntries(v.errors.rows.map((r) => [r.tag, r.band]));
    expect(band).toMatchObject({ OMI: 'zero', COM: 'partial', LAT: 'full', FLG: 'invalid', DIR: 'unset' });
    expect(v.bands.map((g) => g.band)).toEqual(['full', 'partial', 'zero', 'unset', 'invalid']);
  });
});

describe('per-combination list and the example score', () => {
  const w = withWeights({ correct: 2, OMI: 0, COM: 1, LAT: 1, FLG: 0, DIR: 0, FLD: 0, ORD: 0, SHT: 0 });
  it('a correct trial = 100; an error tag alone loses (correct − weight) of the correct weight', () => {
    const c = combinationRows(w, ACT);
    expect(c.correct.result.value).toBe(100);
    const by = Object.fromEntries(c.singles.map((r) => [r.label, r.result]));
    expect(by.OMI.value).toBe(0); expect(by.COM.value).toBe(50); expect(by.COM.deduction).toBe(1);
    expect(c.pairs).toHaveLength(28); // 8 error tags -> 28 pairs
    const pair = c.pairs.find((r) => r.label === 'COM + LAT'); expect(pair.result.value).toBe(0); // deductions add: (2−1) + (2−1) = 2 of 2, floored at 0
  });
  it('미정 weights give 가중치 미설정, never 0', () => {
    const c = combinationRows(withWeights({ correct: 1, OMI: 0 }), ACT);
    expect(c.singles.find((r) => r.label === 'COM').text).toBe('가중치 미설정'); expect(c.singles.find((r) => r.label === 'OMI').result.value).toBe(0);
    expect(combinationRows(createEmptySettings(), ACT).correct.text).toBe('가중치 미설정'); // an empty table never falls back to the provisional demo weights here
  });
  it('example score uses the built-in 10 synthetic units and is the same as the scoring for them', () => {
    const ex = exampleScore(w, ACT);
    expect(ex.n).toBe(10); expect(ex.result.status).toBe('ok'); expect(ex.text).toMatch(/점$/);
    expect(exampleScore(createEmptySettings(), ACT).result.status).not.toBe('ok');
  });
});
