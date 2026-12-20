import { describe, it, expect } from 'vitest';
import { computeValues } from '../../src/scoring_v3/values.js';
import { sampleUnits, unit } from './helpers.js';

const rate = (num, extra = {}) => ({ kind: 'map', type: 'rate', numerator: num.map((ref) => ({ ref })), denominator: [{ ref: 'value:trial_count' }], ...extra });

describe('built-in trial_count', () => {
  it('counts valid units only (practice and invalid are left out)', () => {
    const units = [...sampleUnits(), unit('p', ['HIT'], {}, {}, { practice: true }), unit('i', ['OMI'], {}, {}, { invalid: true })];
    const v = computeValues({}, units);
    expect(v.trial_count).toMatchObject({ status: 'ok', value: 10, source: 'builtin' });
  });

  it('works with no units', () => {
    expect(computeValues({}, []).trial_count.value).toBe(0);
  });
});

describe('map values: counts and rates made from tag counts', () => {
  const v = computeValues({
    hit_rate: rate(['tag:HIT']),
    nrr: rate(['tag:NRS']), // no-response rate = NRS / all trials
    extra_input_count: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:MUL', weight: 1 }, { ref: 'tag:ADI', weight: 1 }] },
    weighted_count: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:OMI', weight: 2 }, { ref: 'tag:WRG', weight: 3 }] },
    hit_count: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:HIT' }] },
  }, sampleUnits());

  it('rate = tag count / trial count', () => {
    expect(v.hit_rate).toMatchObject({ status: 'ok', value: 0.6, type: 'rate', source: 'map' });
    expect(v.nrr).toMatchObject({ status: 'ok', value: 0 });
  });

  it('a count with several tags is a plain sum with raw weights (MUL + ADI)', () => {
    expect(v.extra_input_count.value).toBe(1); // one MUL, no ADI
    expect(v.weighted_count.value).toBe(2 * 2 + 3 * 1); // 2 OMI x2 + 1 WRG x3, raw weights
  });

  it('a count with one tag passes through', () => {
    expect(v.hit_count.value).toBe(6);
  });

  it('flag_error_rate = (FLG + FLD) / trials and direction_error_rate = (DIR + FLD) / trials, written in two steps', () => {
    const units = [unit('1', ['FLG']), unit('2', ['FLD']), unit('3', ['DIR']), unit('4', ['COR']), unit('5', ['COR']), unit('6', ['COR']), unit('7', ['COR']), unit('8', ['COR'])];
    // Step 1: a COUNT (sum mode, raw weights 1,1). Step 2: that count over the trial count.
    const sumOf = (...tags) => ({ kind: 'map', type: 'count', numerator: tags.map((t) => ({ ref: `tag:${t}`, weight: 1 })) });
    const overTrials = (id) => ({ kind: 'map', type: 'rate', numerator: [{ ref: `value:${id}` }], denominator: [{ ref: 'value:trial_count' }] });
    const r = computeValues({
      flag_errors: sumOf('FLG', 'FLD'), flag_error_rate: overTrials('flag_errors'),
      direction_errors: sumOf('DIR', 'FLD'), direction_error_rate: overTrials('direction_errors'),
    }, units);
    expect(r.flag_errors.value).toBe(2);
    expect(r.flag_error_rate.value).toBe(2 / 8);
    expect(r.direction_error_rate.value).toBe(2 / 8);
  });

  it('CAUTION: writing (FLG + FLD) / trials in ONE value gives a MEAN of the two counts, because ratio mode normalizes the numerator weights', () => {
    const units = [unit('1', ['FLG']), unit('2', ['FLD']), unit('3', ['DIR']), unit('4', ['COR'])];
    const r = computeValues({
      one_step: { kind: 'map', type: 'rate', numerator: [{ ref: 'tag:FLG', weight: 1 }, { ref: 'tag:FLD', weight: 1 }], denominator: [{ ref: 'value:trial_count' }] },
    }, units);
    expect(r.one_step.value).toBe(((1 + 1) / 2) / 4); // 0.25, not (1 + 1) / 4 = 0.5
  });

  it('a rate over zero trials is insufficient, never NaN', () => {
    const r = computeValues({ hit_rate: rate(['tag:HIT']) }, []);
    expect(r.hit_rate).toMatchObject({ status: 'insufficient', value: null });
  });

  it('sub types: tag:ANT counts both, tag:ANT:PREP only one', () => {
    const units = [unit('1', ['ANT:PREP']), unit('2', ['ANT:POST']), unit('3', ['COR'])];
    const r = computeValues({
      ant: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:ANT' }] },
      prep: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:ANT:PREP' }] },
    }, units);
    expect([r.ant.value, r.prep.value]).toEqual([2, 1]);
  });

  it('a unit that has both tags is counted once in each, and overlapping errors are counted separately per tag', () => {
    const r = computeValues({
      wrg: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:WRG' }] },
      lat: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:LAT' }] },
    }, sampleUnits());
    expect([r.wrg.value, r.lat.value]).toEqual([1, 1]);
  });
});

describe('aggregates (defined by code, outside the weight map)', () => {
  const defs = {
    rt_mean: { kind: 'aggregate', type: 'time_ms', fn: 'mean', measure: 'rt_ms', where: { tagsAny: ['HIT'] } },
    rt_median: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { tagsAny: ['HIT'] } },
    rt_sd: { kind: 'aggregate', type: 'time_ms', fn: 'sd', measure: 'rt_ms', where: { tagsAny: ['HIT'] } },
    rt_all_median: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms' },
  };
  const v = computeValues(defs, sampleUnits());

  it('mean, median and sample SD of the measure over the matching units', () => {
    expect(v.rt_mean).toMatchObject({ status: 'ok', value: 750, source: 'code' });
    expect(v.rt_median.value).toBe(750);
    expect(v.rt_sd.value).toBeCloseTo(Math.sqrt(175000 / 5), 9); // sample SD of 500..1000 step 100: sum of squares 175000, divided by n-1 = 5
    expect(v.rt_all_median.value).toBe(800); // 500..1000 and 1200: the median of 7 values is the 4th = 800
  });

  it('units without the measure are skipped; too few values -> insufficient', () => {
    expect(computeValues({ sd: defs.rt_sd }, [unit('1', ['HIT'], { rt_ms: 500 })]).sd.status).toBe('insufficient');
    expect(computeValues({ m: defs.rt_mean }, [unit('1', ['HIT']), unit('2', ['HIT'], { rt_ms: null })]).m.status).toBe('insufficient');
  });

  it('where filters by attrs (e.g. switch cue trials)', () => {
    const units = [unit('1', ['COR'], { rt_ms: 900 }, { cue: 'switch' }), unit('2', ['COR'], { rt_ms: 600 }, { cue: 'repeat' }), unit('3', ['COR'], { rt_ms: 700 }, { cue: 'repeat' })];
    const r = computeValues({
      rt_switch: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { attrs: { cue: 'switch' } } },
      rt_repeat: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { attrs: { cue: 'repeat' } } },
      switch_cost_rt: { kind: 'difference', type: 'time_ms', minuend: 'value:rt_switch', subtrahend: 'value:rt_repeat' },
    }, units);
    expect(r.rt_switch.value).toBe(900);
    expect(r.rt_repeat.value).toBe(650);
    expect(r.switch_cost_rt).toMatchObject({ status: 'ok', value: 250, source: 'code' });
  });

  it('a difference is insufficient when one side has no data', () => {
    const r = computeValues({
      a: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { attrs: { cue: 'switch' } } },
      b: { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms', where: { attrs: { cue: 'repeat' } } },
      d: { kind: 'difference', type: 'time_ms', minuend: 'value:a', subtrahend: 'value:b' },
    }, [unit('1', ['COR'], { rt_ms: 900 }, { cue: 'switch' })]);
    expect(r.d).toMatchObject({ status: 'insufficient', value: null });
  });
});

describe('UNDECIDED stubs', () => {
  it("d', beta, PCoT and switch cost (accuracy) are typed stubs: status 'undecided', no number", () => {
    const stubs = ['dprime', 'beta', 'pcot', 'switch_cost_accuracy'];
    const r = computeValues(Object.fromEntries(stubs.map((s) => [s, { kind: 'stub', type: 'other', stub: s }])), sampleUnits());
    for (const s of stubs) expect(r[s]).toMatchObject({ status: 'undecided', value: null, source: 'stub' });
  });
});

describe('dependencies', () => {
  it('values can use other values; a circle is an error', () => {
    const ok = computeValues({
      hits: { kind: 'map', type: 'count', numerator: [{ ref: 'tag:HIT' }] },
      half: { kind: 'map', type: 'rate', numerator: [{ ref: 'value:hits' }], denominator: [{ ref: 'const:12' }] },
    }, sampleUnits());
    expect(ok.half.value).toBe(0.5);
    expect(() => computeValues({
      a: { kind: 'map', type: 'count', numerator: [{ ref: 'value:b' }] },
      b: { kind: 'map', type: 'count', numerator: [{ ref: 'value:a' }] },
    }, [])).toThrow(/itself/);
    expect(() => computeValues({ a: { kind: 'map', numerator: [{ ref: 'value:nope' }] } }, [])).toThrow(/unknown value/);
  });

  it('rejects invalid units', () => {
    expect(() => computeValues({}, [unit('1', ['HIT', 'OMI'])])).toThrow(TypeError);
  });
});
