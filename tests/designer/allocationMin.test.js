// Allocation: recompute policy "once", activity-score window, minimum exposure (reserve / end), link table rules. Numbers are TEST FIXTURES only.
import { describe, expect, it } from 'vitest';
import { addDaysToDate, allocateDay, linksComplete, minExposureReport, resolveAllocationSettings, scoresCutoff, validatePersonalization } from '../../src/designer/allocation.js';
import { ACTIVITY_IDS } from '../../src/designer/dictionary.js';
import { createEmptySettings, linksReport, validateSettings } from '../../src/designer/model.js';
import { parseSettingsJson, settingsToJson } from '../../src/designer/io.js';

const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];
const oneHot = (e) => Object.fromEntries(ELEMS.map((x) => [x, x === e ? 1 : 0]));
const MAIN = ELEMS.slice(0, 5);
const LINKS = Object.fromEntries(ACTIVITY_IDS.map((a, i) => [a, oneHot(MAIN[i % 5])]));
const SCORES = { inhibition: 0.3, selective: 0.4, switching: 0.5, sustained: 0.6, working_memory: 0.7 };
const defaults = { activitiesPerDay: 3, minutes: () => 5 };
const D0 = '2026-12-01';
const day = (n) => addDaysToDate(D0, n - 1); // day number n (1 = first day)
const run = (settings, date, history, over = {}) => allocateDay(settings, over.links ?? LINKS, SCORES, over.activityScores ?? {}, history, date, { defaults, settingsVersion: 1, pool: over.pool });
function simulate(settings, days, over = {}) {
  const history = []; const out = [];
  for (let n = 1; n <= days; n += 1) {
    const r = run(settings, day(n), history, over);
    history.push({ date: day(n), activities: r.activities }); out.push(r);
  }
  return { history, out };
}
const hot12 = () => { const pool = Array.from({ length: 12 }, (_, i) => `a${i + 1}`); return { pool, links: Object.fromEntries(pool.map((a, i) => [a, oneHot(MAIN[i % 5])])) }; };

describe('defaults', () => {
  it('recomputePolicy defaults to "once"; windows 7; minExposure 1; mode reserve', () => {
    const eff = resolveAllocationSettings({}, defaults);
    expect(eff.recomputePolicy).toBe('once'); expect(eff.activityScoreWindowDays).toBe(7); expect(eff.minExposureWindowDays).toBe(7);
    expect(eff.minExposure('dictation')).toBe(1); expect(eff.minExposureMode).toBe('reserve');
    expect(resolveAllocationSettings({ recomputePolicy: 'weekly', minExposure: { dictation: 0 } }, defaults)).toMatchObject({ recomputePolicy: 'weekly' });
  });
  it('validation: windows must be integers >= 1, mode and minimums checked', () => {
    expect(validatePersonalization({ activityScoreWindowDays: 7, minExposureWindowDays: 14, minExposureMode: 'end', minExposure: { dictation: 0, song_word: 2 } }).errors).toEqual([]);
    expect(validatePersonalization({ activityScoreWindowDays: 0 }).errors.length).toBe(1);
    expect(validatePersonalization({ minExposureWindowDays: 2.5 }).errors.length).toBe(1);
    expect(validatePersonalization({ minExposureMode: 'later' }).errors.length).toBe(1);
    expect(validatePersonalization({ minExposure: { nope: 1 } }).errors.length).toBe(1);
  });
  it('JSON export / import keeps the new settings', () => {
    const doc = { ...createEmptySettings(), personalization: { activityScoreWindowDays: 10, minExposure: { dictation: 2 }, minExposureWindowDays: 14, minExposureMode: 'end' } };
    expect(parseSettingsJson(settingsToJson(doc)).settings.personalization).toEqual(doc.personalization);
    expect(validateSettings(doc).errors).toEqual([]);
  });
});

describe('recompute policy "once"', () => {
  it('the ranking cutoff stays the same on every day after the first allocation day', () => {
    const history = [{ date: day(1), activities: ['dictation'] }];
    const cut = (n) => scoresCutoff('once', history, day(n), 0, day(1));
    expect(cut(2)).toBe(day(2)); // first allocation day = the day after the first data
    for (const n of [3, 5, 9, 20]) expect(cut(n)).toBe(day(2));
    expect(scoresCutoff('weekly', history, day(9), 0, day(1))).toBe(day(8));
    expect(scoresCutoff('daily', history, day(9), 0, day(1))).toBe(day(9));
  });
  it('startup days delay the first allocation day; data that arrives later moves it', () => {
    const history = [{ date: day(1), activities: ['x'] }];
    expect(scoresCutoff('once', history, day(10), 3, day(1))).toBe(day(4));
    expect(scoresCutoff('once', history, day(10), 0, day(5))).toBe(day(6));
  });
});

describe('minimum exposure', () => {
  it('default settings: a 7-day run (3 per day, 8 activities) shows every activity at least once', () => {
    const { history } = simulate({}, 7);
    const seen = new Set(history.flatMap((h) => h.activities));
    expect([...seen].sort()).toEqual([...ACTIVITY_IDS].sort());
  });
  it('minExposure 0 for everything switches the rule off', () => {
    const none = Object.fromEntries(ACTIVITY_IDS.map((a) => [a, 0]));
    const r = run({ minExposure: none }, day(3), []);
    expect(r.snapshot.minExposure.below).toEqual([]); expect(r.snapshot.minExposure.filledSlots).toEqual([]);
    expect(r.snapshot.chosen.every((c) => c.rule === 'allocation')).toBe(true);
    const on = run({}, day(3), []);
    expect(on.snapshot.minExposure.filledSlots).toEqual([1]); expect(on.snapshot.chosen[0].rule).toBe('min_exposure'); expect(on.snapshot.chosen[1].rule).toBe('allocation');
  });
  it('reserve: exactly ONE slot goes to the below-minimum activity with the LOWEST activity score; the rest is the greedy choice', () => {
    const scores = { dictation: 80, song_word: 20, recall_answer: 60 };
    const history = [{ date: day(1), activities: ['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'listening_in_noise'] }];
    const r = run({}, day(3), history, { activityScores: scores });
    expect(r.snapshot.minExposure.below).toEqual(['song_word', 'recall_answer', 'dictation']);
    expect(r.activities[0]).toBe('song_word'); expect(r.snapshot.minExposure.filledSlots).toEqual([1]);
    expect(r.snapshot.chosen.filter((c) => c.rule === 'min_exposure').length).toBe(1);
    expect(r.activities.length).toBe(3);
  });
  it('reserve: activities with NO score come first (fixed order among them), then the scored ones, lowest score first', () => {
    const history = [{ date: day(1), activities: ACTIVITY_IDS.slice(0, 5) }]; // below: voice? no -> shape..: the last three (song_word? see list)
    const below = ['recall_answer', 'listening_in_noise', 'dictation'].filter((a) => !ACTIVITY_IDS.slice(0, 5).includes(a));
    expect(below).toEqual(['recall_answer', 'listening_in_noise', 'dictation']);
    expect(run({}, day(3), history, { activityScores: { dictation: 90, recall_answer: 20 } }).activities[0]).toBe('listening_in_noise'); // the only one without a score
    expect(run({}, day(3), history, { activityScores: { listening_in_noise: 5, recall_answer: 20 } }).activities[0]).toBe('dictation'); // no score beats a low score
    expect(run({}, day(3), history, { activityScores: { dictation: 90, recall_answer: 20, listening_in_noise: 50 } }).activities[0]).toBe('recall_answer'); // all scored: lowest first
    expect(run({}, day(3), history).activities[0]).toBe('recall_answer'); // none scored: the default order
    expect(run({ tiebreak: ['dictation'] }, day(3), history).activities[0]).toBe('dictation');
    expect(run({}, day(3), history).snapshot.minExposure.below).toEqual(['recall_answer', 'listening_in_noise', 'dictation']);
  });
  it('unmet minimums are listed in the snapshot with the reason', () => {
    const all = ACTIVITY_IDS;
    // weekly cap: dictation appeared once 3 days ago, needs 2 in 14 days, cap 1 per week -> cannot be placed
    const h1 = [{ date: day(6), activities: ['dictation'] }, { date: day(1), activities: all.filter((a) => a !== 'dictation') }];
    const r1 = run({ minExposure: { dictation: 2 }, minExposureWindowDays: 14, constraints: { weeklyCapPerActivity: 1 } }, day(9), h1);
    expect(r1.snapshot.minExposure.unmet).toEqual([{ activity: 'dictation', required: 2, actual: 1, reason: 'weekly_cap' }]);
    // no free slot: three activities are below, one slot is reserved per day, the others wait
    const h2 = [{ date: day(1), activities: all.slice(0, 5) }];
    const r2 = run({}, day(3), h2);
    expect(r2.snapshot.minExposure.unmet.map((u) => u.reason)).toEqual(r2.snapshot.minExposure.unmet.map(() => 'no_free_slot'));
    expect(r2.snapshot.minExposure.unmet.every((u) => u.required === 1 && u.actual === 0)).toBe(true);
    expect(r2.snapshot.minExposure.unmet.map((u) => u.activity).sort()).toEqual(['dictation', 'listening_in_noise', 'recall_answer'].filter((a) => !r2.activities.includes(a)).sort());
    // consecutive day ('end' mode counts a block): yesterday's activity is below its block minimum and is not placed
    const h3 = Array.from({ length: 6 }, (_, i) => ({ date: day(i + 1), activities: ['instruction_key'] }));
    const r3 = run({ minExposureMode: 'end', minExposure: { instruction_key: 7 } }, day(7), h3);
    expect(r3.snapshot.minExposure.unmet.find((u) => u.activity === 'instruction_key')).toMatchObject({ required: 7, actual: 6 });
    // nothing unmet when everything is placed or the rule is off
    expect(run({ minExposure: Object.fromEntries(all.map((a) => [a, 0])) }, day(3), h2).snapshot.minExposure.unmet).toEqual([]);
  });
  it('windows 7 and 14 differ: an activity last seen 10 days ago is below with 7, not with 14; the two windows are independent', () => {
    const history = [{ date: day(1), activities: ['dictation'] }, ...ACTIVITY_IDS.filter((a) => a !== 'dictation').map((a, i) => ({ date: day(9 + (i % 2)), activities: [a] }))];
    const date = day(11);
    const b7 = run({ minExposureWindowDays: 7 }, date, history).snapshot.minExposure.below;
    const b14 = run({ minExposureWindowDays: 14 }, date, history).snapshot.minExposure.below;
    expect(b7).toEqual(['dictation']); expect(b14).toEqual([]);
    // the activity-score window does not change what is "below" ...
    expect(run({ minExposureWindowDays: 7, activityScoreWindowDays: 14 }, date, history).snapshot.minExposure.below).toEqual(['dictation']);
    expect(run({ minExposureWindowDays: 14, activityScoreWindowDays: 3 }, date, history).snapshot.minExposure.below).toEqual([]);
    // ... and the minimum-exposure window does not change the exposure window (the greedy part)
    const a = run({ activityScoreWindowDays: 14, minExposureWindowDays: 7, minExposure: Object.fromEntries(ACTIVITY_IDS.map((x) => [x, 0])) }, date, history);
    const b = run({ activityScoreWindowDays: 14, minExposureWindowDays: 14, minExposure: Object.fromEntries(ACTIVITY_IDS.map((x) => [x, 0])) }, date, history);
    expect(a.activities).toEqual(b.activities);
    expect(a.snapshot.activityScoreWindowDays).toBe(14);
  });
  it('12 activities: with a 14-day window every activity appears within 14 days; the snapshot lists what is below', () => {
    const { pool, links } = hot12();
    const { history, out } = simulate({ activitiesPerDay: 2, minExposureWindowDays: 14 }, 14, { pool, links });
    expect(new Set(history.flatMap((h) => h.activities)).size).toBe(12);
    expect(out[0].snapshot.minExposure.below.length).toBe(12);
    expect(out[13].snapshot.minExposure.below.length).toBeLessThan(12);
    const seven = simulate({ activitiesPerDay: 2, minExposureWindowDays: 7 }, 8, { pool, links });
    expect(seven.out[7].snapshot.minExposure.windowDays).toBe(7);
  });
  it('end: nothing is reserved early, the missing activities are forced when the days left can no longer hold them; reserve differs', () => {
    const hist = (n) => Array.from({ length: n }, (_, i) => ({ date: day(i + 1), activities: ['instruction_key'] }));
    const early = run({ minExposureMode: 'end' }, day(3), hist(2));
    expect(early.snapshot.minExposure.filledSlots).toEqual([]);
    const reserve = run({ minExposureMode: 'reserve' }, day(3), hist(2));
    expect(reserve.snapshot.minExposure.filledSlots).toEqual([1]);
    const last = run({ minExposureMode: 'end' }, day(7), hist(6), { activityScores: { dictation: 10, song_word: 50 } });
    expect(last.snapshot.minExposure.filledSlots).toEqual([1, 2, 3]); // 7 missing, 3 slots left: the 3 lowest scores are forced
    expect(last.activities[0]).toBe('dictation'); expect(last.activities[1]).toBe('song_word');
    expect(last.snapshot.chosen.every((c) => c.rule === 'min_exposure')).toBe(true);
    expect(last.activities).not.toEqual(run({ minExposureMode: 'reserve' }, day(7), hist(6), { activityScores: { dictation: 10, song_word: 50 } }).activities);
  });
  it('constraints still hold: no activity twice a day, yesterday avoided, weekly cap respected', () => {
    for (const mode of ['reserve', 'end']) {
      const { history, out } = simulate({ minExposureMode: mode }, 12);
      out.forEach((r) => expect(new Set(r.activities).size).toBe(r.activities.length));
      for (let i = 1; i < history.length; i += 1) {
        const prev = new Set(history[i - 1].activities);
        if (!out[i].snapshot.relaxed.includes('avoidConsecutiveDays')) expect(history[i].activities.some((a) => prev.has(a))).toBe(false);
      }
    }
    // a below-minimum activity that already hit the weekly cap is not reserved
    const history = [{ date: day(6), activities: ['dictation'] }, { date: day(1), activities: ACTIVITY_IDS.filter((a) => a !== 'dictation') }];
    const r = run({ minExposure: { dictation: 2 }, minExposureWindowDays: 14, constraints: { weeklyCapPerActivity: 1 } }, day(9), history);
    expect(r.snapshot.minExposure.below).toContain('dictation');
    expect(r.snapshot.chosen[0].rule).not.toBe('min_exposure');
    expect(r.activities).not.toContain('dictation');
  });
  it('is deterministic (same input, history order irrelevant)', () => {
    const { history } = simulate({}, 5);
    expect(run({}, day(6), history)).toEqual(run({}, day(6), [...history].reverse()));
    expect(run({}, day(6), history)).toEqual(run({}, day(6), history));
  });
});

describe('window boundary: day 7 included, day 8 excluded', () => {
  const date = day(20);
  it('minimum exposure window', () => {
    const hist = (gap) => [{ date: addDaysToDate(date, -gap), activities: ['dictation'] }];
    const none = Object.fromEntries(ACTIVITY_IDS.filter((a) => a !== 'dictation').map((a) => [a, 0]));
    expect(run({ minExposure: none }, date, hist(7)).snapshot.minExposure.below).toEqual([]);
    expect(run({ minExposure: none }, date, hist(8)).snapshot.minExposure.below).toEqual(['dictation']);
  });
  it('cumulative exposure window (activityScoreWindowDays)', () => {
    const off = Object.fromEntries(ACTIVITY_IDS.map((a) => [a, 0]));
    const heavy = (gap) => Array.from({ length: 3 }, () => ({ date: addDaysToDate(date, -gap), activities: ['instruction_key', 'cheongbaek_flags'] }));
    const near = run({ minExposure: off, activitiesPerDay: 2, constraints: { avoidConsecutiveDays: false } }, date, heavy(7));
    const far = run({ minExposure: off, activitiesPerDay: 2, constraints: { avoidConsecutiveDays: false } }, date, heavy(8));
    expect(near.activities).not.toEqual(far.activities); // day 7 still counts, day 8 does not
    expect(far.activities).toEqual(run({ minExposure: off, activitiesPerDay: 2 }, date, []).activities);
  });
});

describe('link table: the 정보처리속도 column is informational', () => {
  it('an unset 정보처리속도 cell does not block allocation', () => {
    const links = Object.fromEntries(Object.entries(LINKS).map(([a, row]) => [a, { ...row, processing_speed: null }]));
    expect(linksComplete(links, ACTIVITY_IDS)).toBe(true);
    expect(run({}, day(3), [], { links }).snapshot.mode).toBe('allocation');
  });
  it('the row-sum check ignores the 정보처리속도 cell', () => {
    const doc = { ...createEmptySettings(), activityElementLinks: { song_word: { sustained: 0.6, selective: 0.4, processing_speed: 1 } } };
    const r = linksReport(doc);
    expect(r.rowSums.song_word).toBe(1);
    expect(r.warnings.some((w) => w.startsWith('song_word') && w.includes('합이'))).toBe(false);
  });
});

describe('minimum exposure load check', () => {
  it('sum / (N x window days), warns above 0.6', () => {
    const base = minExposureReport({}, defaults, ACTIVITY_IDS);
    expect(base).toMatchObject({ sum: 8, capacity: 21, warn: false }); expect(base.ratio).toBeCloseTo(8 / 21, 3);
    const heavy = minExposureReport({ minExposure: { dictation: 4, song_word: 4 }, activitiesPerDay: 3, minExposureWindowDays: 7 }, defaults, ACTIVITY_IDS);
    expect(heavy.sum).toBe(14); expect(heavy.warn).toBe(true); // 14 > 21 x 0.6 = 12.6
  });
});
