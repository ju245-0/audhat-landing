import { describe, it, expect } from 'vitest';
import config from '../../src/config/instructionKeyJudgement.json';
import { instructionUnit, judgeInstruction, judgementWindows } from '../../src/activities/instructionKey/judgement.js';
import { CORRECT_TAGS, ERROR_TAGS } from '../../src/scoring_v3/constants.js';
import { parseTag, tagKind, validateUnit } from '../../src/scoring_v3/tags.js';

describe('SHT and INS are registered error tags', () => {
  it('are in ERROR_TAGS, parse, and count as errors; COR stays a correct tag', () => {
    expect(ERROR_TAGS).toEqual(expect.arrayContaining(['SHT', 'INS']));
    expect(CORRECT_TAGS).toContain('COR');
    for (const t of ['SHT', 'INS']) { expect(parseTag(t)).toEqual({ code: t, sub: null }); expect(tagKind(t)).toBe('error'); }
    expect(() => parseTag('SHX')).toThrow(TypeError);
  });
  it('a unit may carry SHT or INS alone, but not together with COR', () => {
    expect(() => validateUnit({ id: 'a', tags: ['SHT'] })).not.toThrow();
    expect(() => validateUnit({ id: 'b', tags: ['INS'] })).not.toThrow();
    expect(() => validateUnit({ id: 'c', tags: ['COR', 'SHT'] })).toThrow(TypeError);
  });
});

describe('instruction judgment: one instruction = one unit', () => {
  it('exact count is COR, fewer is SHT, more is INS', () => {
    expect(judgeInstruction(2, 2)).toEqual(['COR']);
    expect(judgeInstruction(1, 2)).toEqual(['SHT']);
    expect(judgeInstruction(0, 2)).toEqual(['SHT']);
    expect(judgeInstruction(3, 2)).toEqual(['INS']);
    expect(judgeInstruction(1, 1)).toEqual(['COR']);
  });
  it('rejects bad counts', () => {
    expect(() => judgeInstruction(-1, 2)).toThrow(RangeError);
    expect(() => judgeInstruction(1.5, 2)).toThrow(RangeError);
    expect(() => judgeInstruction(1, 0)).toThrow(RangeError);
  });
  it('makes ONE unit per instruction (not one per press), valid for scoring_v3', () => {
    const u = instructionUnit({ id: 'i1', pressCount: 3, requiredCount: 2, key: 'bu' });
    expect(u.tags).toEqual(['INS']);
    expect(u.attrs).toEqual({ requiredCount: 2, pressCount: 3, key: 'bu' });
    expect(() => validateUnit(u)).not.toThrow();
    expect(instructionUnit({ id: 'p', pressCount: 2, requiredCount: 2, practice: true }).practice).toBe(true);
  });
});

describe('instructionKeyJudgement.json skeleton', () => {
  it('has COR and LAT windows with null values and a comment, and nothing else is filled in', () => {
    for (const k of ['cor', 'lat']) {
      expect(config[k].windowStartMs).toBeNull();
      expect(config[k].windowEndMs).toBeNull();
      expect(typeof config[k].comment).toBe('string');
    }
  });
  it('null means "not set" (never 0)', () => {
    const w = judgementWindows();
    expect(w.cor).toEqual({ startMs: null, endMs: null, isSet: false });
    expect(w.lat.isSet).toBe(false);
    expect(judgementWindows({ cor: { windowStartMs: 0, windowEndMs: 3000 }, lat: { windowStartMs: 3000, windowEndMs: null } }))
      .toEqual({ cor: { startMs: 0, endMs: 3000, isSet: true }, lat: { startMs: 3000, endMs: null, isSet: false } });
  });
});
