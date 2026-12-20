// 개별 설계의 순수 부분: 활동 난이도 키(옛 저장본 포함), 개별 선택 문서 검증, 주 요소 묶음, 난이도 선택 규칙, 풀 필터(선택 없음 = 지금 그대로).
import { describe, expect, it } from 'vitest';
import { createEmptySettings, validateSettings } from '../../src/designer/model.js';
import { diffSettings, parseSettingsJson, settingsToJson } from '../../src/designer/io.js';
import { difficultyOf, isDifficulty, validateActivityDifficulty } from '../../src/designer/difficulty.js';
import { PLAN_SCHEMA_VERSION, difficultyPick, elementGroups, mainElementOf, poolWithPlan, validatePlan } from '../../src/designer/individual.js';
import { ACTIVITY_IDS } from '../../src/designer/dictionary.js';
import { allocateDay } from '../../src/designer/allocation.js';

const links = { instruction_key: { sustained: 0.17, inhibition: 0.33, working_memory: 0.5 }, cheongbaek_flags: { sustained: 0.4, inhibition: 0.4, working_memory: 0.2 },
  recall_answer: { sustained: 0.4, working_memory: 0.6 }, dictation: { sustained: 0.25, working_memory: 0.75 }, song_word: { selective: 0.17, sustained: 0.5, inhibition: 0.17, working_memory: 0.16 } };
const S = (extra = {}) => ({ ...createEmptySettings(), activityElementLinks: links, ...extra });

describe('activityDifficulty (a key of the settings version)', () => {
  it('scale 1~5, one decimal, null/blank = 미정; no default values exist', () => {
    expect([1, 5, 2.5, 3].every(isDifficulty)).toBe(true); expect([0, 6, 2.55, '3', NaN, null].some(isDifficulty)).toBe(false);
    expect(difficultyOf(createEmptySettings(), 'dictation')).toBeNull(); expect(difficultyOf({ activityDifficulty: { dictation: 4 } }, 'dictation')).toBe(4);
    expect(validateActivityDifficulty(undefined)).toEqual([]); expect(validateActivityDifficulty({ dictation: null, song_word: 2.5 })).toEqual([]);
    expect(validateActivityDifficulty({ nope: 1 })[0]).toMatch(/알 수 없는 활동/); expect(validateActivityDifficulty({ dictation: 9 })[0]).toMatch(/1~5/); expect(validateActivityDifficulty([])).toHaveLength(1);
  });
  it('an OLD saved version (no key) still parses, validates and reads as all 미정; the key survives export/import and shows in a compare', () => {
    const old = JSON.stringify({ schemaVersion: 1, settingsVersion: 3, savedAt: '2026-10-01T00:00:00.000Z', note: '옛 저장본', activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: links, tagThresholds: {} });
    const r = parseSettingsJson(old); expect(r.errors).toEqual([]);
    expect(ACTIVITY_IDS.every((a) => difficultyOf(r.settings, a) === null)).toBe(true); expect(validateSettings(r.settings).errors).toEqual([]);
    const next = { ...r.settings, activityDifficulty: { dictation: 4, recall_answer: 2 } };
    const back = parseSettingsJson(settingsToJson(next)); expect(back.errors).toEqual([]); expect(back.settings.activityDifficulty).toEqual({ dictation: 4, recall_answer: 2 });
    expect(diffSettings(r.settings, next).some((d) => d.table === 'activityDifficulty' && d.row === 'dictation')).toBe(true);
    expect(validateSettings({ ...r.settings, activityDifficulty: { dictation: 7 } }).errors.join()).toMatch(/activityDifficulty\.dictation/);
  });
});

describe('개별 선택 문서', () => {
  it('validates schema, activities (known, unique, at least one), rule and note; cleans to the known keys in the dictionary order', () => {
    const ok = validatePlan({ schemaVersion: PLAN_SCHEMA_VERSION, activities: ['dictation', 'song_word'], rule: 'difficulty', note: '메모', extra: 1 });
    expect(ok.errors).toEqual([]); expect(ok.document).toEqual({ schemaVersion: 1, activities: ['song_word', 'dictation'], rule: 'difficulty', note: '메모' });
    expect(validatePlan({ schemaVersion: 1, activities: [] }).errors[0]).toMatch(/하나 이상/); expect(validatePlan({ schemaVersion: 1, activities: ['x'] }).errors[0]).toMatch(/알 수 없는 활동/);
    expect(validatePlan({ schemaVersion: 1, activities: ['dictation', 'dictation'] }).errors[0]).toMatch(/두 번/); expect(validatePlan({ schemaVersion: 2, activities: ['dictation'] }).errors[0]).toMatch(/schemaVersion/);
    expect(validatePlan({ schemaVersion: 1, activities: ['dictation'], rule: 'x' }).errors[0]).toMatch(/rule/); expect(validatePlan({ schemaVersion: 1, activities: ['dictation'], note: 'a'.repeat(201) }).errors[0]).toMatch(/note/);
    expect(validatePlan(null).document).toBeNull(); expect(validatePlan({ schemaVersion: 1, activities: ['dictation'] }).document.rule).toBe('none');
  });
});

describe('selection rule', () => {
  const settings = S({ activityDifficulty: { instruction_key: 4, cheongbaek_flags: 2, recall_answer: 3, dictation: 1, song_word: 5 } });
  it('the main element comes from the connection map (largest of the five main elements)', () => {
    expect(mainElementOf(settings, 'instruction_key')).toBe('working_memory'); expect(mainElementOf(settings, 'cheongbaek_flags')).toBe('sustained'); // 0.4 / 0.4 tie -> first in element order
    expect(mainElementOf(settings, 'song_word')).toBe('sustained'); expect(mainElementOf(settings, 'voice_reaction')).toBeNull();
    expect(elementGroups(settings, ['instruction_key', 'recall_answer', 'dictation', 'cheongbaek_flags'])).toEqual({ working_memory: ['instruction_key', 'recall_answer', 'dictation'], sustained: ['cheongbaek_flags'] });
  });
  it('startup days: the easiest first; after that the difficulty order rotates day by day', () => {
    const g = ['instruction_key', 'recall_answer', 'dictation']; // 4, 3, 1
    expect(difficultyPick(g, settings, { dayIndex: 1, startupDays: 2 })).toBe('dictation'); expect(difficultyPick(g, settings, { dayIndex: 2, startupDays: 2 })).toBe('dictation');
    expect([3, 4, 5, 6].map((d) => difficultyPick(g, settings, { dayIndex: d, startupDays: 2 }))).toEqual(['dictation', 'recall_answer', 'instruction_key', 'dictation']);
  });
  it('a group with any 미정 difficulty (or a single member) is left alone', () => {
    expect(difficultyPick(['dictation', 'recall_answer'], S({ activityDifficulty: { dictation: 1 } }))).toBeNull(); expect(difficultyPick(['dictation'], settings)).toBeNull();
  });
});

describe('pool filter', () => {
  const pool = ['instruction_key', 'cheongbaek_flags', 'recall_answer', 'dictation', 'song_word'];
  const settings = S({ activityDifficulty: { instruction_key: 4, cheongbaek_flags: 2, recall_answer: 3, dictation: 1, song_word: 5 } });
  it('no plan (or ignore on an "all" day) = the pool unchanged: today\'s behavior', () => {
    expect(poolWithPlan(pool, null, settings)).toEqual(pool); expect(poolWithPlan(pool, { activities: ['dictation'], rule: 'none' }, settings, { ignore: true })).toEqual(pool);
  });
  it('a plan keeps its activities in pool order; an empty overlap falls back to the whole pool', () => {
    expect(poolWithPlan(pool, { activities: ['dictation', 'song_word'], rule: 'none' }, settings)).toEqual(['dictation', 'song_word']);
    expect(poolWithPlan(pool, { activities: ['voice_reaction'], rule: 'none' }, settings)).toEqual(pool);
  });
  it('rule difficulty reduces each element group to one; the allocation engine itself is unchanged and just receives the smaller pool', () => {
    const plan = { activities: pool, rule: 'difficulty' };
    const day1 = poolWithPlan(pool, plan, settings, { dayIndex: 1, startupDays: 1 }); // working_memory: instruction_key 4, recall_answer 3, dictation 1 -> dictation; sustained: cheongbaek 2, song_word 5 -> cheongbaek
    expect(day1).toEqual(['cheongbaek_flags', 'dictation']);
    const r = allocateDay({ activitiesPerDay: 2 }, links, {}, {}, [], '2026-12-09', { pool: day1, defaults: { activitiesPerDay: 2, minutes: () => 5 } });
    expect(r.activities.every((a) => day1.includes(a))).toBe(true); expect(new Set(r.activities).size).toBe(r.activities.length);
    expect(poolWithPlan(pool, plan, S(), { dayIndex: 1 })).toEqual(pool); // no difficulty set anywhere: the rule does nothing
  });
});
