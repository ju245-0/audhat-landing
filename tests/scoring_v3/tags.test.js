import { describe, it, expect } from 'vitest';
import {
  ACTIVITY_IDS, AUXILIARY_TAGS, CORRECT_TAGS, ELEMENTS, ERROR_TAGS, STUB_IDS, WM_LABELS,
} from '../../src/scoring_v3/constants.js';
import { countTag, parseTag, tagKind, tagMatches, unitMatchesWhere, validateUnit } from '../../src/scoring_v3/tags.js';
import { ACTIVITIES } from '../../src/activities.js';
import { unit } from './helpers.js';

describe('tag codes', () => {
  it('has the codes from the brief', () => {
    expect([...CORRECT_TAGS]).toEqual(['HIT', 'COR', 'CRJ']);
    expect([...ERROR_TAGS]).toEqual(['OMI', 'WRG', 'COM', 'LAT', 'ANT', 'NRS', 'SWF', 'FLG', 'DIR', 'FLD', 'NEG', 'ORD', 'SHT', 'INS', 'RMF']); // SHT and INS added in step 5, RMF in step 5 part 2
    expect([...AUXILIARY_TAGS]).toEqual(['MUL', 'ADI', 'INP', 'CRY']);
  });

  it('tagKind: correct / error / auxiliary', () => {
    expect(tagKind('HIT')).toBe('correct');
    expect(tagKind('LAT')).toBe('error');
    expect(tagKind('ANT:PREP')).toBe('error');
    expect(tagKind('MUL')).toBe('auxiliary');
  });

  it('ANT has the sub types PREP and POST; no other tag has sub types; unknown codes fail', () => {
    expect(parseTag('ANT:PREP')).toEqual({ code: 'ANT', sub: 'PREP' });
    expect(parseTag('ANT:POST')).toEqual({ code: 'ANT', sub: 'POST' });
    expect(parseTag('ANT')).toEqual({ code: 'ANT', sub: null });
    expect(() => parseTag('ANT:LATE')).toThrow(TypeError);
    expect(() => parseTag('HIT:X')).toThrow(TypeError);
    expect(() => parseTag('ZZZ')).toThrow(TypeError);
    expect(() => parseTag('')).toThrow(TypeError);
    expect(() => parseTag('ANT:PREP:X')).toThrow(TypeError);
  });

  it('a bare tag reference matches its sub types; a full reference matches only itself', () => {
    expect(tagMatches('ANT:PREP', 'ANT')).toBe(true);
    expect(tagMatches('ANT:PREP', 'ANT:PREP')).toBe(true);
    expect(tagMatches('ANT:PREP', 'ANT:POST')).toBe(false);
    expect(tagMatches('ANT', 'ANT:PREP')).toBe(false);
    expect(tagMatches('HIT', 'COR')).toBe(false);
  });
});

describe('judgment unit rule: exactly one of correct or error', () => {
  it('accepts one correct tag, or one or more error tags (overlap allowed), plus auxiliary tags', () => {
    expect(() => validateUnit(unit('a', ['HIT']))).not.toThrow();
    expect(() => validateUnit(unit('b', ['WRG', 'LAT']))).not.toThrow(); // overlapping error reasons
    expect(() => validateUnit(unit('c', ['COM', 'MUL']))).not.toThrow();
    expect(() => validateUnit(unit('d', ['COM', 'ANT:PREP']))).not.toThrow();
    expect(() => validateUnit(unit('e', ['COR', 'INP']))).not.toThrow();
  });

  it('rejects correct + error, two correct tags, no correct/error tag, repeated tags, unknown tags', () => {
    expect(() => validateUnit(unit('a', ['HIT', 'LAT']))).toThrow(/either correct or error/);
    expect(() => validateUnit(unit('b', ['HIT', 'COR']))).toThrow(/at most one correct/);
    expect(() => validateUnit(unit('c', ['MUL']))).toThrow(/needs one correct/);
    expect(() => validateUnit(unit('d', []))).toThrow(/needs one correct/);
    expect(() => validateUnit(unit('e', ['OMI', 'OMI']))).toThrow(/not repeat/);
    expect(() => validateUnit(unit('f', ['HIT', 'XXX']))).toThrow(TypeError);
  });

  it('checks measures and attrs', () => {
    expect(() => validateUnit(unit('a', ['HIT'], { rt_ms: NaN }))).toThrow(TypeError);
    expect(() => validateUnit(unit('a', ['HIT'], { rt_ms: '5' }))).toThrow(TypeError);
    expect(() => validateUnit(unit('a', ['HIT'], { rt_ms: null }))).not.toThrow();
    expect(() => validateUnit({ id: 'x', tags: ['HIT'], attrs: [] })).toThrow(TypeError);
    expect(() => validateUnit(null)).toThrow(TypeError);
  });

  it('practice and invalid units are not checked (they are left out of every calculation)', () => {
    expect(() => validateUnit({ id: 'p', tags: [], practice: true })).not.toThrow();
    expect(() => validateUnit({ id: 'p', tags: ['HIT', 'LAT'], invalid: true })).not.toThrow();
  });
});

describe('counting and filters', () => {
  const units = [unit('1', ['HIT']), unit('2', ['ANT:PREP']), unit('3', ['ANT:POST', 'COM']), unit('4', ['WRG', 'LAT'], {}, { cue: 'switch' })];

  it('countTag counts units, a unit once; a bare code includes sub types', () => {
    expect(countTag(units, 'ANT')).toBe(2);
    expect(countTag(units, 'ANT:PREP')).toBe(1);
    expect(countTag(units, 'WRG')).toBe(1);
    expect(countTag(units, 'MUL')).toBe(0);
  });

  it('unitMatchesWhere: tagsAll, tagsAny, tagsNone, attrs', () => {
    expect(unitMatchesWhere(units[3], { tagsAll: ['WRG', 'LAT'] })).toBe(true);
    expect(unitMatchesWhere(units[3], { tagsAll: ['WRG', 'OMI'] })).toBe(false);
    expect(unitMatchesWhere(units[2], { tagsAny: ['ANT', 'HIT'] })).toBe(true);
    expect(unitMatchesWhere(units[0], { tagsNone: ['HIT'] })).toBe(false);
    expect(unitMatchesWhere(units[3], { attrs: { cue: 'switch' } })).toBe(true);
    expect(unitMatchesWhere(units[0], { attrs: { cue: 'switch' } })).toBe(false);
    expect(unitMatchesWhere(units[0])).toBe(true);
  });
});

describe('fixed lists', () => {
  it('6 elements: 5 main + 1 auxiliary (보조 요소)', () => {
    expect(ELEMENTS).toHaveLength(6);
    expect(ELEMENTS.filter((e) => e.tier === 'main')).toHaveLength(5);
    expect(ELEMENTS.filter((e) => e.tier === 'auxiliary').map((e) => e.name)).toEqual(['정보처리속도']);
  });

  it('3 working-memory labels (no score)', () => {
    expect(WM_LABELS.map((l) => l.name)).toEqual(['음운 루프', '일화적 완충기', '중앙집행기']);
  });

  it('activity ids are the same as src/activities.js', () => {
    expect([...ACTIVITY_IDS].sort()).toEqual(ACTIVITIES.map((a) => a.id).sort());
  });

  it('stub ids', () => {
    expect([...STUB_IDS]).toEqual(['dprime', 'beta', 'pcot', 'switch_cost_accuracy']);
  });
});
