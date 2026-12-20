// Check-mode judgment panel (step 9): key names with meanings, tag glosses, one plain-Korean line per trial, wrapped long text.
import { describe, expect, it } from 'vitest';
import { attrsText, keyLabel, tagGloss, trialSummary } from '../src/ui/judgmentSummary.js';
import { TAG_GLOSS } from '../src/ui/judgmentSummary.js';
import { AUXILIARY_TAGS, CORRECT_TAGS, ERROR_TAGS } from '../src/scoring_v3/constants.js';

describe('judgment summary', () => {
  it('key names carry their meaning (arrow / shape)', () => {
    expect(keyLabel('bu')).toBe('파랑 위(▲)');
    expect(keyLabel('wd')).toBe('흰색 아래(▼)');
    expect(keyLabel('t')).toBe('세모(△)');
    expect(keyLabel('s')).toBe('네모(□)');
    expect(keyLabel('space')).toBe('스페이스');
    expect(keyLabel('weird')).toBe('weird');
  });
  it('every tag of the scoring rules has a gloss', () => {
    for (const t of [...CORRECT_TAGS, ...ERROR_TAGS, ...AUXILIARY_TAGS]) expect(TAG_GLOSS[t], t).toBeTruthy();
    expect(tagGloss('ANT:PREP')).toBe('ANT:PREP=너무 빠름(예기)(PREP)');
  });
  it('one line: trial, stimulus, keys with time after the first sound, tags with gloss, reaction time', () => {
    const line = trialSummary({
      trialId: 'b1t2', onsets: [1000],
      units: [{ id: 'u', tags: ['HIT'], measures: { rt_ms: 450.4 }, attrs: { cue: 'switch', correctKey: 't' } }],
      presses: [{ key: 't', timeStamp: 1450 }, { key: 's', timeStamp: 2100 }],
    });
    expect(line).toBe('문제 b1t2 · 자극: switch / t · 누른 키 세모(△) +450ms, 네모(□) +1100ms · 판정: HIT=맞음 · 반응시간: 450ms');
    expect(trialSummary({ trialId: 'x', units: [{ tags: ['OMI'], measures: {}, attrs: {} }], presses: [], onsets: [] })).toContain('누른 키 없음');
    expect(trialSummary({ trialId: 'x', units: [], presses: [], onsets: [] })).toContain('단위 없음');
  });
  it('typed answers are shown in the line', () => {
    expect(trialSummary({ trialId: 'q', units: [{ tags: ['WRG'], measures: {}, attrs: {} }], answer: { inputMode: 'keyboard', text: '사자' } })).toContain('입력(키보드): 사자');
  });
  it('attrs become readable text; key ids become key labels', () => {
    expect(attrsText({ pressed: 's', correctKey: 't', n: 2, none: null })).toBe('pressed: 네모(□) · correctKey: 세모(△) · n: 2');
  });
});

describe('block-style trials stay one readable line', () => {
  it('many units are counted by tag and many presses are cut after 8', () => {
    const units = Array.from({ length: 10 }, (_, i) => ({ tags: i < 7 ? ['COR'] : ['OMI'], measures: { rt_ms: 100 + i }, attrs: {} }));
    const presses = Array.from({ length: 12 }, (_, i) => ({ key: 't', timeStamp: 1000 + i * 100 }));
    const line = trialSummary({ trialId: 'b1', units, presses, onsets: [1000] });
    expect(line).toContain('단위 10개: COR=맞음 7개, OMI=빠짐(놓침) 3개');
    expect(line).toContain('… 외 4개');
    expect(line).toContain('반응시간: 100ms, 101ms, 102ms …');
    expect(line.length).toBeLessThan(600);
  });
});
