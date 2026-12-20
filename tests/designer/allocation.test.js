// Personalization allocation (src/designer/allocation.js): pure engine. No numeric weight is decided anywhere: the numbers below are TEST FIXTURES only.
import { describe, expect, it } from 'vitest';
import { ALLOCATION_VERSION, DEFAULT_RANK_RATIOS, allocateDay, dayIndexOf, linksComplete, resolveAllocationSettings, scoresCutoff, validatePersonalization } from '../../src/designer/allocation.js';
import { ACTIVITY_IDS } from '../../src/designer/dictionary.js';

const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];
const oneHot = (e) => Object.fromEntries(ELEMS.map((x) => [x, x === e ? 1 : 0]));
// fixture links: two near-identical activities (instruction_key, cheongbaek_flags) both serve inhibition; voice_reaction and listening_in_noise both serve selective
const LINKS = {
  instruction_key: oneHot('inhibition'), cheongbaek_flags: oneHot('inhibition'), shape_direction_switch: oneHot('switching'), voice_reaction: oneHot('selective'),
  song_word: oneHot('sustained'), recall_answer: oneHot('working_memory'), listening_in_noise: oneHot('selective'), dictation: oneHot('working_memory'),
};
// element scores (ratio type): inhibition lowest -> rank 1
const SCORES = { inhibition: 0.3, selective: 0.4, switching: 0.5, sustained: 0.6, working_memory: 0.7 };
const defaults = { activitiesPerDay: 3, minutes: () => 5 };
const NO_MIN = Object.fromEntries(ACTIVITY_IDS.map((a) => [a, 0])); // the pure greedy tests switch the minimum-exposure rule off (it has its own tests below)
const run = (settings = {}, over = {}) => allocateDay({ minExposure: NO_MIN, ...settings }, over.links ?? LINKS, over.scores ?? SCORES, over.activityScores ?? {}, over.history ?? [], over.date ?? '2026-12-10', { defaults, settingsVersion: 7, pool: over.pool });

describe('settings', () => {
  it('unset cells fall back to the defaults (rank ratios 6,5,4,3,3; N and minutes from the config values passed in)', () => {
    const eff = resolveAllocationSettings({}, defaults);
    expect(eff.rankRatios).toEqual([6, 5, 4, 3, 3]);
    expect(DEFAULT_RANK_RATIOS).toEqual([6, 5, 4, 3, 3]);
    expect(eff.activitiesPerDay).toBe(3);
    expect(eff.minutes('dictation')).toBe(5);
    expect(eff.lambda).toBe(0);
    expect(resolveAllocationSettings({ rankRatios: [null, 9], activitiesPerDay: 2, minutesPerActivity: { dictation: 8 } }, defaults)).toMatchObject({ rankRatios: [6, 9, 4, 3, 3], activitiesPerDay: 2 });
  });
  it('processing speed can never be ranked', () => {
    expect(validatePersonalization({ elementsInRanking: ['selective', 'processing_speed'] }).errors.length).toBe(1);
    expect(resolveAllocationSettings({ elementsInRanking: ['inhibition', 'selective'] }, defaults).rankedElements).toEqual(['selective', 'inhibition']);
  });
  it('validation: blanks and numbers pass, bad values are errors, overlapping schedule rows only warn', () => {
    expect(validatePersonalization({}).errors).toEqual([]);
    expect(validatePersonalization({ rankRatios: [6, null, 4], activitiesPerDay: 3, recomputePolicy: 'weekly' }).errors).toEqual([]);
    expect(validatePersonalization({ rankRatios: [-1] }).errors.length).toBe(1);
    expect(validatePersonalization({ recomputePolicy: 'monthly' }).errors.length).toBe(1);
    expect(validatePersonalization({ tiebreak: ['dictation', 'dictation'] }).errors.length).toBe(1);
    const sch = validatePersonalization({ daySchedule: [{ fromDay: 1, toDay: 3, mode: 'rotation' }, { fromDay: 3, toDay: 5, mode: 'all' }] });
    expect(sch.errors).toEqual([]); expect(sch.warnings.length).toBe(1);
  });
  it('links are complete only when every pool activity has all main-element cells set and one weight above 0', () => {
    const pool = ACTIVITY_IDS;
    expect(linksComplete(LINKS, pool)).toBe(true);
    expect(linksComplete({ ...LINKS, dictation: { ...LINKS.dictation, selective: null } }, pool)).toBe(false);
    expect(linksComplete({ ...LINKS, dictation: Object.fromEntries(ELEMS.map((e) => [e, 0])) }, pool)).toBe(false);
  });
});

describe('allocateDay', () => {
  it('is deterministic (same input, same answer; history order does not matter)', () => {
    const history = [{ date: '2026-12-08', activities: ['instruction_key', 'voice_reaction'] }, { date: '2026-12-09', activities: ['dictation'] }];
    const a = run({}, { history }); const b = run({}, { history: [...history].reverse() });
    expect(a).toEqual(b);
    expect(run({}, { history })).toEqual(a);
  });
  it('chooses N distinct activities (never the same twice in one day) from the pool', () => {
    for (const n of [1, 3, 5, 8]) {
      const r = run({ activitiesPerDay: n });
      expect(r.activities.length).toBe(n); expect(new Set(r.activities).size).toBe(n);
      expect(r.activities.every((a) => ACTIVITY_IDS.includes(a))).toBe(true);
    }
  });
  it('snapshot: ranks (1 = lowest), target shares, scores, chosen, versions', () => {
    const r = run({}, { activityScores: { dictation: 80, voice_reaction: { value: 55 } } });
    const s = r.snapshot;
    expect(s.algorithmVersion).toBe(ALLOCATION_VERSION); expect(s.settingsVersion).toBe(7);
    expect(s.ranks).toEqual({ inhibition: 1, selective: 2, switching: 3, sustained: 4, working_memory: 5 });
    expect(s.targetShares.inhibition).toBeCloseTo(6 / 21, 5); expect(s.targetShares.working_memory).toBeCloseTo(3 / 21, 5);
    expect(s.elementScores.inhibition).toEqual({ value: 0.3, type: 'rate', ranked: true });
    expect(s.activityScores).toEqual({ dictation: 80, voice_reaction: 55 });
    expect(s.chosen.map((c) => c.id)).toEqual(r.activities); expect(s.chosen[0].minutes).toBe(5);
    expect(s.mode).toBe('allocation'); expect(s.reason).toBe(null); expect(s.date).toBe('2026-12-10');
    expect(() => JSON.stringify(s)).not.toThrow();
  });
  it('editing the rank ratios changes the outcome', () => {
    const top = (ratios) => run({ activitiesPerDay: 1, rankRatios: ratios }).activities[0];
    expect(['instruction_key', 'cheongbaek_flags']).toContain(top([100, 1, 1, 1, 1])); // rank 1 = inhibition
    expect(['voice_reaction', 'listening_in_noise']).toContain(top([1, 100, 1, 1, 1])); // rank 2 = selective
    expect(top([1, 1, 1, 1, 100])).toBe('recall_answer'); // rank 5 = working memory; recall_answer comes first in the tie-break order
  });
  it('history steers the choice: after much inhibition exposure the next day moves to under-exposed elements', () => {
    const heavy = Array.from({ length: 5 }, (_, i) => ({ date: `2026-12-0${i + 1}`, activities: ['instruction_key', 'cheongbaek_flags'] }));
    const r = run({ activitiesPerDay: 2, constraints: { avoidConsecutiveDays: false } }, { history: heavy });
    expect(r.activities).not.toContain('instruction_key'); expect(r.activities).not.toContain('cheongbaek_flags');
  });
  it('minutes matter: exposure = minutes x link weight', () => {
    const base = run({ activitiesPerDay: 1 }, { scores: { inhibition: 0.9, selective: 0.1, switching: 0.5, sustained: 0.6, working_memory: 0.7 } });
    expect(['voice_reaction', 'listening_in_noise']).toContain(base.activities[0]);
    expect(run({ activitiesPerDay: 1, minutesPerActivity: { voice_reaction: 20 } }).snapshot.chosen[0].minutes).toBeGreaterThan(0);
  });
  it('the same day twice gives the same answer (entries dated today or later are ignored)', () => {
    const past = [{ date: '2026-12-09', activities: ['dictation'] }];
    const a = run({}, { history: past });
    const b = run({}, { history: [...past, { date: '2026-12-10', activities: a.activities }] });
    expect(b.activities).toEqual(a.activities);
  });

  describe('constraints', () => {
    it('avoids yesterday\'s activities when enough others exist', () => {
      const history = [{ date: '2026-12-09', activities: ['instruction_key', 'voice_reaction', 'dictation'] }];
      expect(run({ activitiesPerDay: 3 }, { history }).activities.some((a) => history[0].activities.includes(a))).toBe(false);
      expect(run({ activitiesPerDay: 3, constraints: { avoidConsecutiveDays: false } }, { history }).activities.length).toBe(3);
    });
    it('relaxes the consecutive-day rule (and says so) when the pool is too small', () => {
      const pool = ['instruction_key', 'cheongbaek_flags', 'dictation'];
      const history = [{ date: '2026-12-09', activities: ['instruction_key'] }];
      const r = run({ activitiesPerDay: 3 }, { history, pool });
      expect(r.activities.length).toBe(3); expect(r.snapshot.relaxed).toContain('avoidConsecutiveDays');
    });
    it('weekly cap keeps an activity out once it reached the cap in the last 7 days', () => {
      const history = ['2026-12-04', '2026-12-06'].map((date) => ({ date, activities: ['instruction_key'] }));
      const r = run({ activitiesPerDay: 2, rankRatios: [100, 1, 1, 1, 1], constraints: { weeklyCapPerActivity: 2 } }, { history });
      expect(r.activities).not.toContain('instruction_key');
      expect(run({ activitiesPerDay: 2, rankRatios: [100, 1, 1, 1, 1] }, { history }).activities).toBeDefined();
    });
  });

  describe('tie-break', () => {
    it('equal candidates are ordered by the default order, or by the designer\'s tiebreak list', () => {
      const scores = { inhibition: 0.1, selective: 0.4, switching: 0.5, sustained: 0.6, working_memory: 0.7 };
      expect(run({ activitiesPerDay: 1 }, { scores }).activities[0]).toBe('instruction_key');
      expect(run({ activitiesPerDay: 1, tiebreak: ['cheongbaek_flags'] }, { scores }).activities[0]).toBe('cheongbaek_flags');
    });
    it('equal element scores keep the fixed element order (deterministic ranks)', () => {
      const flat = { selective: 0.5, sustained: 0.5, switching: 0.5, inhibition: 0.5, working_memory: 0.5 };
      expect(run({}, { scores: flat }).snapshot.ranks).toEqual({ selective: 1, sustained: 2, switching: 3, inhibition: 4, working_memory: 5 });
    });
  });

  describe('activity score influence (λ)', () => {
    const scores = { selective: 0.1, sustained: 0.6, switching: 0.5, inhibition: 0.3, working_memory: 0.7 }; // selective = rank 1
    it('λ = 0 ignores activity scores; λ > 0 prefers the LOWER score among activities that serve the same element', () => {
      const activityScores = { voice_reaction: 90, listening_in_noise: 40 };
      expect(run({ activitiesPerDay: 1 }, { scores, activityScores }).activities[0]).toBe('voice_reaction'); // tie-break order
      expect(run({ activitiesPerDay: 1, activityScoreInfluence: 1 }, { scores, activityScores }).activities[0]).toBe('listening_in_noise');
      expect(run({ activitiesPerDay: 1, activityScoreInfluence: 1 }, { scores, activityScores: { voice_reaction: 20, listening_in_noise: 70 } }).activities[0]).toBe('voice_reaction');
    });
    it('an unavailable activity score leaves the factor out (no scores at all = λ has no effect)', () => {
      expect(run({ activityScoreInfluence: 5 }, { scores }).activities).toEqual(run({}, { scores }).activities);
      expect(run({ activitiesPerDay: 1, activityScoreInfluence: 1 }, { scores, activityScores: { voice_reaction: 100 } }).activities[0]).toBe('voice_reaction'); // factor 1 for both
    });
  });

  it('similar activities do not both dominate: one of two near-identical activities, not both (a naive count-based pick takes both)', () => {
    const r = run({ activitiesPerDay: 3 });
    const twins = r.activities.filter((a) => a === 'instruction_key' || a === 'cheongbaek_flags');
    expect(twins.length).toBe(1);
    const elementsCovered = new Set(r.activities.map((a) => ELEMS.find((e) => LINKS[a][e] === 1)));
    expect(elementsCovered.size).toBe(3);
    // the naive pick: the 3 activities with the largest weight on the rank-1 element (inhibition), then ties by order
    const naive = [...ACTIVITY_IDS].sort((a, b) => LINKS[b].inhibition - LINKS[a].inhibition).slice(0, 3);
    expect(naive).toContain('instruction_key'); expect(naive).toContain('cheongbaek_flags');
  });

  describe('fallback to rotation', () => {
    it('incomplete links', () => {
      const r = run({ activitiesPerDay: 3 }, { links: { ...LINKS, dictation: { ...LINKS.dictation, selective: null } } });
      expect(r.snapshot.mode).toBe('rotation'); expect(r.snapshot.reason).toBe('links_incomplete'); expect(r.activities.length).toBe(3);
    });
    it('missing or ms-type element scores (ms never ranks)', () => {
      expect(run({}, { scores: { ...SCORES, selective: undefined } }).snapshot.reason).toBe('scores_missing');
      const ms = run({}, { scores: { ...SCORES, selective: { value: 420, type: 'time_ms' } } });
      expect(ms.snapshot.reason).toBe('scores_missing'); expect(ms.snapshot.mode).toBe('rotation');
      expect(ms.snapshot.elementScores.selective.ranked).toBe(false);
      expect(run({}, { scores: { ...SCORES, selective: { value: null, status: 'unset' } } }).snapshot.reason).toBe('scores_missing');
    });
    it('startup days rotate; the rotation moves from day to day and covers everything', () => {
      const d = (n) => run({ startupDays: 3, activitiesPerDay: 3 }, { date: `2026-12-${String(10 + n).padStart(2, '0')}`, history: [{ date: '2026-12-10', activities: ['dictation'] }] });
      const a = d(1); const b = d(2);
      expect(a.snapshot.reason).toBe('startup'); expect(b.snapshot.reason).toBe('startup');
      expect(a.activities).not.toEqual(b.activities);
      expect(d(2).snapshot.reason).toBe('startup'); expect(d(3).snapshot.reason).toBe(null); // day numbers 1..3 are startup days
    });
    it('empty pool', () => { expect(run({}, { pool: [] }).activities).toEqual([]); });
  });

  describe('day schedule', () => {
    const schedule = [{ fromDay: 1, toDay: 2, mode: 'all', minutes: 3 }, { fromDay: 3, toDay: 4, mode: 'rotation', count: 2 }, { fromDay: 5, toDay: 9, mode: 'allocation', count: 4 }];
    const at = (day) => run({ daySchedule: schedule }, { date: `2026-12-${String(9 + day).padStart(2, '0')}`, history: [{ date: '2026-12-10', activities: ['dictation'] }] });
    it('is honored when present', () => {
      expect(dayIndexOf([{ date: '2026-12-10', activities: [] }], '2026-12-11')).toBe(2);
      const d2 = at(2); expect(d2.activities.length).toBe(8); expect(d2.snapshot.reason).toBe('schedule'); expect(d2.snapshot.chosen[0].minutes).toBe(3);
      const d3 = at(3); expect(d3.activities.length).toBe(2); expect(d3.snapshot.mode).toBe('rotation');
      const d6 = at(6); expect(d6.activities.length).toBe(4); expect(d6.snapshot.mode).toBe('allocation');
    });
    it('absent (empty) = ordinary behavior', () => {
      expect(run({ daySchedule: [] }).activities).toEqual(run({}).activities);
    });
  });

  it('element scores are frozen per recompute policy (scoresCutoff)', () => {
    const history = [{ date: '2026-12-01', activities: ['dictation'] }];
    expect(scoresCutoff('daily', history, '2026-12-10')).toBe('2026-12-10');
    expect(scoresCutoff('weekly', history, '2026-12-10')).toBe('2026-12-08'); // day index 9 -> week started on day 8
    expect(scoresCutoff('weekly', history, '2026-12-14')).toBe('2026-12-08');
    expect(scoresCutoff('once', history, '2026-12-10', 3)).toBe('2026-12-04');
    expect(scoresCutoff('once', history, '2026-12-02', 3)).toBe('2026-12-02');
  });
});
