import { describe, it, expect } from 'vitest';
import { computeActivityScore, defaultTagWeights, unitDeduction } from '../../src/scoring_v3/activityScore.js';
import { scoreActivity } from '../../src/scoring_v3/activity.js';
import { validateActivityDefinition } from '../../src/scoring_v3/validate.js';
import { ELEMENT_IDS } from '../../src/scoring_v3/constants.js';
import { fakeDefinition, sampleUnits, unit } from './helpers.js';

describe('activity score: deduction form (weights come from the designer window; the correct weight is not fixed at 1)', () => {
  // units([[tags, count], ...]) builds `count` units that each carry `tags`
  const units = (spec) => spec.flatMap(([tags, count], g) => Array.from({ length: count }, (_, i) => unit(`${g}-${i}`, tags)));
  const W = { HIT: 1, LAT: 0.5, WRG: 0 };

  it('defaults: every weight is 0, so the activity score is "weights not set" (가중치 미설정), not a number', () => {
    expect(Object.values(defaultTagWeights()).every((v) => v === 0)).toBe(true);
    expect(computeActivityScore(units([[['HIT'], 5]]))).toEqual({ status: 'unset', value: null, n: 5, reason: 'weights_not_set' });
    expect(computeActivityScore(units([[['HIT'], 5]]), { tagWeights: { LAT: 0.5 } }).status).toBe('unset'); // error weights alone are not enough
  });

  it('no-overlap case: 6 correct (w=1), 2 LAT (w=0.5), 2 WRG (w=0) -> 70', () => {
    const r = computeActivityScore(units([[['HIT'], 6], [['LAT'], 2], [['WRG'], 2]]), { tagWeights: W });
    expect(r.status).toBe('ok');
    expect(r.max).toBe(10);
    expect(r.deduction).toBe(3); // 2 x (1 - 0.5) + 2 x (1 - 0)
    expect(r.value).toBeCloseTo(70, 12);
  });

  it('overlap case: 6 correct, 2 LAT, 1 WRG, 1 WRG+LAT -> 65 (deductions of overlapping error tags are added)', () => {
    const r = computeActivityScore(units([[['HIT'], 6], [['LAT'], 2], [['WRG'], 1], [['WRG', 'LAT'], 1]]), { tagWeights: W });
    expect(r.deduction).toBe(3.5); // 1 + 1 + (1 + 0.5)
    expect(r.value).toBeCloseTo(65, 12);
  });

  it('per-unit floor ON (one unit loses at most the correct weight) gives 70 for the overlap case; the default is OFF', () => {
    const u = units([[['HIT'], 6], [['LAT'], 2], [['WRG'], 1], [['WRG', 'LAT'], 1]]);
    expect(computeActivityScore(u, { tagWeights: W }, { activityScoreUnitFloor: true }).value).toBeCloseTo(70, 12);
    expect(computeActivityScore(u, { tagWeights: W }, { activityScoreUnitFloor: false }).value).toBeCloseTo(65, 12);
    expect(computeActivityScore(u, { tagWeights: W }).value).toBeCloseTo(65, 12);
  });

  it('the correct weight is not fixed at 1: correct weight 2 with error weights scaled gives the same percentage', () => {
    const u = units([[['HIT'], 6], [['LAT'], 2], [['WRG'], 2]]);
    const r = computeActivityScore(u, { tagWeights: { HIT: 2, LAT: 1, WRG: 0 } });
    expect(r.max).toBe(20);
    expect(r.value).toBeCloseTo(70, 12);
    expect(computeActivityScore(units([[['COR'], 3]]), { tagWeights: { COR: 2, LAT: 1 } }).status).toBe('ok'); // any correct tag can carry the weight
  });

  it('with the same correct weight, the error weights decide the score (LAT = 1 with correct = 2 is half credit)', () => {
    expect(computeActivityScore(units([[['HIT'], 5], [['LAT'], 5]]), { tagWeights: { HIT: 2, LAT: 1 } }).value).toBeCloseTo(75, 12);
  });

  it('an error weight larger than the correct weight is rejected with status "invalid" (it would add points)', () => {
    const r = computeActivityScore(units([[['HIT'], 3], [['LAT'], 1]]), { tagWeights: { HIT: 1, LAT: 1.5 } });
    expect(r).toMatchObject({ status: 'invalid', value: null, reason: 'error_weight_above_correct', tags: ['LAT'] });
    expect(computeActivityScore(units([[['HIT'], 3]]), { tagWeights: { HIT: 1, WRG: 1 } }).status).toBe('ok'); // equal is allowed (no deduction)
  });

  it('floors the score at 0 and caps it at 100', () => {
    const many = units([[['HIT'], 1], [['WRG', 'LAT', 'OMI', 'COM'], 4]]);
    expect(computeActivityScore(many, { tagWeights: { HIT: 1, LAT: 0, WRG: 0, OMI: 0, COM: 0 } }).value).toBe(0); // deductions 16 against max 5
    expect(computeActivityScore(units([[['HIT'], 4]]), { tagWeights: { HIT: 1 } }).value).toBe(100);
  });

  it('optional overlap strategies (min / max / mean) deduct once; they are off by default (default = sum)', () => {
    const u = [...units([[['HIT'], 1]]), unit('x', ['WRG', 'LAT'])]; // tag weights 0 and 0.5, correct weight 1
    const tw = { HIT: 1, LAT: 0.5, WRG: 0 };
    const score = (overlapRule) => computeActivityScore(u, { tagWeights: tw }, { overlapRule }).value;
    expect(score(undefined)).toBeCloseTo((100 * (2 - 1.5)) / 2, 12); // sum (default): 25
    expect(score('sum')).toBeCloseTo(25, 12);
    expect(score('min')).toBeCloseTo((100 * (2 - 1)) / 2, 12); // lowest weight 0 -> deduct 1
    expect(score('max')).toBeCloseTo((100 * (2 - 0.5)) / 2, 12); // highest weight 0.5 -> deduct 0.5
    expect(score('mean')).toBeCloseTo((100 * (2 - 0.75)) / 2, 12); // mean weight 0.25 -> deduct 0.75
    expect(() => computeActivityScore(u, { tagWeights: tw }, { overlapRule: 'median' })).toThrow(TypeError);
  });

  it('auxiliary tags never change the score; ANT sub types fall back to the ANT weight', () => {
    const tw = { HIT: 1, COM: 0.25, ANT: 0.4, 'ANT:PREP': 0.1 };
    const run = (tags) => computeActivityScore([unit('a', ['HIT']), unit('b', tags)], { tagWeights: tw }).value;
    expect(run(['COM', 'MUL'])).toBeCloseTo(run(['COM']), 12);
    expect(run(['ANT:POST'])).toBeCloseTo((100 * (2 - 0.6)) / 2, 12); // falls back to ANT 0.4
    expect(run(['ANT:PREP'])).toBeCloseTo((100 * (2 - 0.9)) / 2, 12); // its own weight 0.1
  });

  it('unitDeduction: correct units lose nothing', () => {
    expect(unitDeduction(unit('1', ['HIT']), { HIT: 1 }, 1)).toBe(0);
    expect(unitDeduction(unit('2', ['LAT']), { HIT: 1, LAT: 0.5 }, 1)).toBe(0.5);
  });

  it('practice and invalid units are left out; no valid units -> insufficient', () => {
    const list = [unit('1', ['HIT']), unit('2', ['OMI'], {}, {}, { practice: true }), unit('3', ['OMI'], {}, {}, { invalid: true })];
    expect(computeActivityScore(list, { tagWeights: { HIT: 1 } })).toMatchObject({ status: 'ok', value: 100, n: 1 });
    expect(computeActivityScore([], { tagWeights: { HIT: 1 } })).toEqual({ status: 'insufficient', value: null, n: 0 });
  });

  it('rejects negative, non-numeric or unknown tag weights, and correct tags that disagree', () => {
    const one = [unit('1', ['HIT'])];
    expect(() => computeActivityScore(one, { tagWeights: { HIT: -1 } })).toThrow(TypeError);
    expect(() => computeActivityScore(one, { tagWeights: { HIT: 'x' } })).toThrow(TypeError);
    expect(() => computeActivityScore(one, { tagWeights: { ZZZ: 1 } })).toThrow(TypeError);
    expect(() => computeActivityScore(one, { tagWeights: { HIT: 1, COR: 2 } })).toThrow(/share one weight/);
    expect(computeActivityScore(one, { tagWeights: { HIT: 1, COR: 1, CRJ: 0 } }).status).toBe('ok'); // equal, or 0 (ignored), is fine
  });
});

describe('three independent branches', () => {
  const r = scoreActivity(fakeDefinition(), sampleUnits());

  it('values, indicators, elements and the activity score all come from the same judgment units', () => {
    expect(r.trialCount).toBe(10);
    expect(r.values.hit_rate.value).toBe(0.6);
    expect(r.indicators.hit_rate).toEqual({ status: 'ok', value: 0.6 });
    expect(r.indicators.extra_input_count.value).toBe(1);
    expect(r.indicators.rt_median.value).toBe(750); // median of the 6 HIT reaction times 500..1000
  });

  it('an element is computed from values directly (not from indicators): weighted mean with direction alignment', () => {
    // sustained = (2 x hit_rate + 1 x (1 - omission_rate)) / 3 = (2 x 0.6 + 0.8) / 3
    expect(r.elements.sustained.status).toBe('ok');
    expect(r.elements.sustained.value).toBeCloseTo((2 * 0.6 + 1 * 0.8) / 3, 12);
  });

  it('an RT value stays in raw ms with no normalization', () => {
    expect(r.elements.processing_speed).toEqual({ status: 'ok', value: 750 }); // ms as measured, not scaled
  });

  it('all six elements are listed; those without any connection are "unset" (가중치 미설정)', () => {
    expect(Object.keys(r.elements)).toEqual([...ELEMENT_IDS]);
    expect(r.elements.selective).toEqual({ status: 'unset', value: null, reason: 'no_connections' });
  });

  it('the activity score has its own weights: 10 units, correct 1, LAT 0.5, WRG/OMI/COM 0 -> deductions 2 + 1.5 + 1 = 4.5 -> 55', () => {
    // OMI x2 = 2; the WRG+LAT unit loses (1-0) + (1-0.5) = 1.5; the COM unit loses 1; MUL is auxiliary and changes nothing
    expect(r.activityScore).toMatchObject({ status: 'ok', n: 10, max: 10, deduction: 4.5 });
    expect(r.activityScore.value).toBeCloseTo(55, 12);
    const max = scoreActivity(fakeDefinition(), sampleUnits(), { overlapRule: 'max' }); // optional strategy: the WRG+LAT unit loses only 0.5
    expect(max.activityScore.value).toBeCloseTo(65, 12);
    const min = scoreActivity(fakeDefinition(), sampleUnits(), { overlapRule: 'min' });
    expect(min.activityScore.value).toBeCloseTo(60, 12);
  });

  it('with no activity-score weights the activity score is "unset" while the other branches still work', () => {
    const r2 = scoreActivity(fakeDefinition({ activityScore: {} }), sampleUnits());
    expect(r2.activityScore).toMatchObject({ status: 'unset', value: null });
    expect(r2.indicators.hit_rate.value).toBe(0.6);
  });

  it('an error weight above the correct weight shows "invalid" for the activity score only', () => {
    const r2 = scoreActivity(fakeDefinition({ activityScore: { tagWeights: { HIT: 1, LAT: 2 } } }), sampleUnits());
    expect(r2.activityScore).toMatchObject({ status: 'invalid', value: null });
    expect(r2.indicators.hit_rate.value).toBe(0.6);
  });

  it('changing the element weights does not change indicators or the activity score (independent branches)', () => {
    const def = fakeDefinition();
    def.elements.sustained.numerator[0].weight = 5;
    const r2 = scoreActivity(def, sampleUnits());
    expect(r2.elements.sustained.value).not.toBeCloseTo(r.elements.sustained.value, 6);
    expect(r2.indicators).toEqual(r.indicators);
    expect(r2.activityScore).toEqual(r.activityScore);
  });

  it('a value that feeds several targets passes the WHOLE value to each', () => {
    const def = fakeDefinition();
    def.elements.selective = { numerator: [{ ref: 'value:hit_rate' }] };
    const r2 = scoreActivity(def, sampleUnits());
    expect(r2.elements.selective.value).toBe(0.6);
    expect(r2.indicators.hit_rate.value).toBe(0.6);
  });

  it('a stub value connected to a target gives insufficient (no number is invented)', () => {
    const def = fakeDefinition();
    def.values.dprime = { kind: 'stub', type: 'other', stub: 'dprime' };
    def.indicators.dprime = { numerator: [{ ref: 'value:dprime' }] };
    const r2 = scoreActivity(def, sampleUnits());
    expect(r2.values.dprime.status).toBe('undecided');
    expect(r2.indicators.dprime).toEqual({ status: 'insufficient', value: null });
  });

  it('working-memory labels attach to indicators and carry no score', () => {
    const def = fakeDefinition();
    def.indicators.hit_rate.wmLabel = 'phonological_loop';
    const r2 = scoreActivity(def, sampleUnits());
    expect(r2.indicators.hit_rate).toEqual({ status: 'ok', value: 0.6, wmLabel: 'phonological_loop' });
  });
});

describe('definition checks', () => {
  const errorsOf = (mutate, settings) => {
    const def = fakeDefinition();
    mutate(def);
    return validateActivityDefinition(def, settings).errors.join(' | ');
  };

  it('the fake definition is valid', () => {
    expect(validateActivityDefinition(fakeDefinition()).errors).toEqual([]);
  });

  it('every value must connect to an indicator or an element', () => {
    expect(errorsOf((d) => { d.values.orphan = { kind: 'map', type: 'count', numerator: [{ ref: 'tag:ADI' }] }; })).toMatch(/orphan.*not connected/);
  });

  it('a value used only by a connected difference counts as connected', () => {
    const e = errorsOf((d) => {
      d.values.a = { kind: 'aggregate', type: 'time_ms', fn: 'median', measure: 'rt_ms' };
      d.values.b = { kind: 'aggregate', type: 'time_ms', fn: 'mean', measure: 'rt_ms' };
      d.values.cost = { kind: 'difference', type: 'time_ms', minuend: 'value:a', subtrahend: 'value:b' };
      d.indicators.cost = { numerator: [{ ref: 'value:cost' }] };
    });
    expect(e).toBe('');
  });

  it('RT (time_ms) values are not mixed with other values in one target', () => {
    expect(errorsOf((d) => { d.elements.processing_speed.numerator.push({ ref: 'value:hit_rate', weight: 1 }); })).toMatch(/time \(ms\) values must not be mixed/);
  });

  it("direction 'lower' is only for rate values", () => {
    expect(errorsOf((d) => { d.indicators.extra_input_count.numerator[0].direction = 'lower'; })).toMatch(/only for rate values/);
  });

  it('RT element: undecided by default (warning); when set, RT values may only go to that element', () => {
    expect(validateActivityDefinition(fakeDefinition()).warnings.join(' ')).toMatch(/rtElementId/);
    expect(errorsOf(() => {}, { rtElementId: 'processing_speed' })).toBe('');
    expect(errorsOf(() => {}, { rtElementId: 'selective' })).toMatch(/RT values may only go to the RT element "selective"/);
  });

  it('catches circles, unknown refs, duplicates, bad weights, unknown elements, unknown labels, unknown tags', () => {
    expect(errorsOf((d) => { d.values.a = { kind: 'map', type: 'count', numerator: [{ ref: 'value:b' }] }; d.values.b = { kind: 'map', type: 'count', numerator: [{ ref: 'value:a' }] }; d.indicators.x = { numerator: [{ ref: 'value:a' }] }; })).toMatch(/circle/);
    expect(errorsOf((d) => { d.indicators.x = { numerator: [{ ref: 'value:nope' }] }; })).toMatch(/unknown value "nope"/);
    expect(errorsOf((d) => { d.indicators.x = { numerator: [{ ref: 'value:hit_rate' }, { ref: 'value:hit_rate' }] }; })).toMatch(/listed twice/);
    expect(errorsOf((d) => { d.indicators.x = { numerator: [{ ref: 'value:hit_rate', weight: -1 }, { ref: 'value:omission_rate' }] }; })).toMatch(/weight must be/);
    expect(errorsOf((d) => { d.elements.not_an_element = { numerator: [{ ref: 'value:hit_rate' }] }; })).toMatch(/unknown element/);
    expect(errorsOf((d) => { d.indicators.hit_rate.wmLabel = 'nope'; })).toMatch(/unknown wmLabel/);
    expect(errorsOf((d) => { d.values.hit_rate.numerator[0].ref = 'tag:ZZZ'; })).toMatch(/unknown tag code/);
    expect(errorsOf((d) => { d.indicators.x = { numerator: [{ ref: 'tag:HIT' }] }; })).toMatch(/not allowed here/);
    expect(errorsOf((d) => { d.activityId = 'nope'; })).toMatch(/unknown activityId/);
  });

  it('checks the activity-score tag weights (unknown tag, negative weight, correct tags that disagree) but not "error above correct" (that is a status)', () => {
    expect(errorsOf((d) => { d.activityScore = { tagWeights: { ZZZ: 1 } }; })).toMatch(/activityScore.tagWeights/);
    expect(errorsOf((d) => { d.activityScore = { tagWeights: { HIT: -1 } }; })).toMatch(/activityScore.tagWeights/);
    expect(errorsOf((d) => { d.activityScore = { tagWeights: { HIT: 1, COR: 2 } }; })).toMatch(/share one weight/);
    expect(errorsOf((d) => { d.activityScore = { tagWeights: { HIT: 1, LAT: 2 } }; })).toBe('');
  });

  it('scoreActivity throws on an invalid definition (nothing is computed from a broken rule)', () => {
    const def = fakeDefinition();
    def.values.orphan = { kind: 'map', type: 'count', numerator: [{ ref: 'tag:ADI' }] };
    expect(() => scoreActivity(def, sampleUnits())).toThrow(/not connected/);
  });
});
