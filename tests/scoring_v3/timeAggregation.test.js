import { describe, it, expect } from 'vitest';
import { PERIOD_PRESETS, aggregateOverTime, resolvePeriod } from '../../src/scoring_v3/timeAggregation.js';
import { DEFAULT_SETTINGS } from '../../src/scoring_v3/constants.js';
import { scoreActivity } from '../../src/scoring_v3/activity.js';
import { fakeDefinition, unit } from './helpers.js';

describe('selectable period', () => {
  const anchor = '2026-11-18T15:30:00.000Z';
  const UTC = { utcOffsetMinutes: 0 }; // these cases check the period lengths on UTC days; the default (Korea time) is tested below

  it('1 day = the calendar day that contains the anchor', () => {
    expect(resolvePeriod(PERIOD_PRESETS.day, anchor, UTC)).toMatchObject({ from: '2026-11-18T00:00:00.000Z', to: '2026-11-18T23:59:59.999Z' });
  });

  it('2 days = that day and the day before', () => {
    expect(resolvePeriod(PERIOD_PRESETS.twoDays, anchor, UTC)).toMatchObject({ from: '2026-11-17T00:00:00.000Z', to: '2026-11-18T23:59:59.999Z' });
  });

  it('1 week = the last 7 days including the anchor day', () => {
    expect(resolvePeriod(PERIOD_PRESETS.week, anchor, UTC)).toMatchObject({ from: '2026-11-12T00:00:00.000Z', to: '2026-11-18T23:59:59.999Z' });
  });

  it('custom: date-only edges cover whole days; instants are used as given', () => {
    expect(resolvePeriod({ kind: 'custom', from: '2026-11-10', to: '2026-11-12' }, anchor, UTC)).toMatchObject({ from: '2026-11-10T00:00:00.000Z', to: '2026-11-12T23:59:59.999Z' });
    expect(resolvePeriod({ kind: 'custom', from: '2026-11-10T08:00:00.000Z', to: '2026-11-10T09:00:00.000Z' }, anchor)).toMatchObject({ from: '2026-11-10T08:00:00.000Z', to: '2026-11-10T09:00:00.000Z' });
  });

  it('the DEFAULT day boundary is Korea time (UTC+9, utcOffsetMinutes = 540)', () => {
    expect(DEFAULT_SETTINGS.utcOffsetMinutes).toBe(540);
    // 2026-11-18T20:00Z is already 2026-11-19 05:00 in Korea, so "today" is the Korean 19th: 2026-11-18T15:00Z .. 2026-11-19T14:59:59.999Z
    expect(resolvePeriod(PERIOD_PRESETS.day, '2026-11-18T20:00:00.000Z'))
      .toMatchObject({ from: '2026-11-18T15:00:00.000Z', to: '2026-11-19T14:59:59.999Z' });
    // 2026-11-18T10:00Z is 19:00 on the Korean 18th
    expect(resolvePeriod(PERIOD_PRESETS.day, '2026-11-18T10:00:00.000Z'))
      .toMatchObject({ from: '2026-11-17T15:00:00.000Z', to: '2026-11-18T14:59:59.999Z' });
    expect(resolvePeriod(PERIOD_PRESETS.twoDays, '2026-11-18T10:00:00.000Z').from).toBe('2026-11-16T15:00:00.000Z');
    expect(resolvePeriod(PERIOD_PRESETS.week, '2026-11-18T10:00:00.000Z').from).toBe('2026-11-11T15:00:00.000Z');
    // date-only custom edges are Korean calendar days too
    expect(resolvePeriod({ kind: 'custom', from: '2026-11-19', to: '2026-11-19' }, anchor))
      .toMatchObject({ from: '2026-11-18T15:00:00.000Z', to: '2026-11-19T14:59:59.999Z' });
  });

  it('a session just before Korean midnight and one just after land in different days by default', () => {
    const day18 = resolvePeriod(PERIOD_PRESETS.day, '2026-11-18T10:00:00.000Z'); // Korean 18th
    const inDay = (iso) => Date.parse(iso) >= Date.parse(day18.from) && Date.parse(iso) <= Date.parse(day18.to);
    expect(inDay('2026-11-18T14:59:59.999Z')).toBe(true); // 23:59:59.999 in Korea
    expect(inDay('2026-11-18T15:00:00.000Z')).toBe(false); // 00:00:00 on the Korean 19th
    expect(inDay('2026-11-17T15:00:00.000Z')).toBe(true); // 00:00:00 on the Korean 18th
  });

  it('days follow an explicit utcOffsetMinutes (0 = UTC)', () => {
    expect(resolvePeriod(PERIOD_PRESETS.day, '2026-11-18T20:00:00.000Z', UTC))
      .toMatchObject({ from: '2026-11-18T00:00:00.000Z', to: '2026-11-18T23:59:59.999Z' });
  });

  it('rejects bad input', () => {
    expect(() => resolvePeriod({ kind: 'days', days: 0 }, anchor)).toThrow(TypeError);
    expect(() => resolvePeriod({ kind: 'days', days: 1.5 }, anchor)).toThrow(TypeError);
    expect(() => resolvePeriod({ kind: 'month' }, anchor)).toThrow(TypeError);
    expect(() => resolvePeriod({ kind: 'custom', from: '2026-11-12', to: '2026-11-10' }, anchor)).toThrow(TypeError);
    expect(() => resolvePeriod({ kind: 'custom', from: 'x', to: '2026-11-10' }, anchor)).toThrow(TypeError);
    expect(() => resolvePeriod({ kind: 'days', days: 1 }, 'not a date')).toThrow(TypeError);
  });
});

describe('time aggregation (weighted mean per indicator / element / activity score)', () => {
  // two sessions with hit rates 0.5 and 1.0
  const session = (sessionId, recordedAt, hits, total) => {
    const units = [
      ...Array.from({ length: hits }, (_, i) => unit(`h${i}`, ['HIT'], { rt_ms: 600 })),
      ...Array.from({ length: total - hits }, (_, i) => unit(`o${i}`, ['OMI'])),
    ];
    return { activityId: 'song_word', sessionId, recordedAt, result: scoreActivity(fakeDefinition(), units) };
  };
  const all = [session('a', '2026-11-17T10:00:00.000Z', 5, 10), session('b', '2026-11-18T10:00:00.000Z', 10, 10), session('old', '2026-11-01T10:00:00.000Z', 0, 10)];
  const period = resolvePeriod(PERIOD_PRESETS.twoDays, '2026-11-18T12:00:00.000Z');

  it('uses only sessions inside the period', () => {
    const r = aggregateOverTime(all, { period });
    expect(r.sessions).toBe(2);
  });

  it('equal default weights: a plain mean of the per-activity values', () => {
    const r = aggregateOverTime(all, { period });
    expect(r.indicators.hit_rate.value).toBeCloseTo(0.75, 12);
    expect(r.indicators.hit_rate.n).toBe(2);
    expect(r.activityScores.song_word.value).toBeCloseTo((50 + 100) / 2, 12);
  });

  it('weights are normalized to sum 1: weights 3,1 and 6,2 give the same weighted mean', () => {
    const w = (table) => ({ weightFn: ({ sessionId }) => table[sessionId] });
    const a = aggregateOverTime(all, { period, ...w({ a: 3, b: 1 }) });
    const b = aggregateOverTime(all, { period, ...w({ a: 6, b: 2 }) });
    expect(a.indicators.hit_rate.value).toBeCloseTo((3 * 0.5 + 1 * 1.0) / 4, 12);
    expect(b.indicators.hit_rate.value).toBeCloseTo(a.indicators.hit_rate.value, 12);
  });

  it('a weight of 0 leaves that session out; all weights 0 -> unset', () => {
    const only = aggregateOverTime(all, { period, weightFn: ({ sessionId }) => (sessionId === 'b' ? 1 : 0) });
    expect(only.indicators.hit_rate.value).toBeCloseTo(1, 12);
    const none = aggregateOverTime(all, { period, weightFn: () => 0 });
    expect(none.indicators.hit_rate.status).toBe('unset');
  });

  it('elements without connections stay unset; a connected element is aggregated', () => {
    const r = aggregateOverTime(all, { period });
    expect(r.elements.selective).toMatchObject({ status: 'unset', value: null });
    expect(r.elements.sustained.status).toBe('ok');
    expect(r.elements.sustained.value).toBeCloseTo((((2 * 0.5 + 0.5) / 3) + ((2 * 1 + 1) / 3)) / 2, 12);
  });

  it('no sessions in the period -> insufficient (not 0, not NaN)', () => {
    const empty = aggregateOverTime(all, { period: resolvePeriod(PERIOD_PRESETS.day, '2026-12-25T00:00:00.000Z') });
    expect(empty.sessions).toBe(0);
    expect(empty.indicators).toEqual({});
    expect(empty.elements.sustained).toMatchObject({ status: 'insufficient', value: null });
  });

  it('values that are not ok (e.g. a session with no data) are left out of the mean', () => {
    const bad = { activityId: 'song_word', sessionId: 'bad', recordedAt: '2026-11-18T11:00:00.000Z', result: scoreActivity(fakeDefinition(), []) };
    const r = aggregateOverTime([...all, bad], { period });
    expect(r.indicators.hit_rate.value).toBeCloseTo(0.75, 12);
    expect(r.indicators.hit_rate.n).toBe(2);
  });

  it('recordedAt is compared as an instant', () => {
    const odd = { ...all[0], recordedAt: '2026-11-16T15:00:00Z' }; // no fraction digits; exactly at the start of the (Korean-day) period
    expect(aggregateOverTime([odd], { period }).sessions).toBe(1);
    expect(aggregateOverTime([{ ...all[0], recordedAt: '2026-11-16T14:59:59.999Z' }], { period }).sessions).toBe(0); // 1 ms earlier: outside
  });
});
