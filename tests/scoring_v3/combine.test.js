import { describe, it, expect } from 'vitest';
import { combine, effectiveWeights, normalizeWeights } from '../../src/scoring_v3/combine.js';

const item = (value, weight) => ({ value, weight });

describe('weight normalization', () => {
  it('normalizes weights to sum 1', () => {
    expect(normalizeWeights([2, 4])).toEqual([2 / 6, 4 / 6]);
    expect(normalizeWeights([0, 0])).toBeNull();
  });

  it('ratio mode: numerator 2,4 and denominator 2,5 -> a*(2/6)+b*(4/6) over a2*(2/7)+b2*(5/7)', () => {
    const r = combine({ numerator: [item(10, 2), item(20, 4)], denominator: [item(5, 2), item(7, 5)] });
    expect(r.status).toBe('ok');
    expect(r.value).toBeCloseTo((10 * (2 / 6) + 20 * (4 / 6)) / (5 * (2 / 7) + 7 * (5 / 7)), 12);
  });

  it('weights 6,8 give the same result as 3,4 (only the proportions matter in ratio mode)', () => {
    const a = combine({ numerator: [item(10, 6), item(20, 8)], denominator: [item(5, 6), item(7, 8)] });
    const b = combine({ numerator: [item(10, 3), item(20, 4)], denominator: [item(5, 3), item(7, 4)] });
    expect(a.value).toBeCloseTo(b.value, 12);
    // weighted mean written as "numerator over a constant 1"
    const m1 = combine({ numerator: [item(0.5, 6), item(1, 8)], denominator: [item(1, 1)] });
    const m2 = combine({ numerator: [item(0.5, 3), item(1, 4)], denominator: [item(1, 1)] });
    expect(m1.value).toBeCloseTo(m2.value, 12);
    expect(m1.value).toBeCloseTo((0.5 * 3 + 1 * 4) / 7, 12);
  });

  it('numerator and denominator weights are normalized separately', () => {
    // numerator weights 1,1 (-> 1/2 each), denominator weights 1,3 (-> 1/4, 3/4)
    const r = combine({ numerator: [item(8, 1), item(12, 1)], denominator: [item(4, 1), item(8, 3)] });
    expect(r.value).toBeCloseTo(10 / (4 * 0.25 + 8 * 0.75), 12);
  });
});

describe('sum mode (numerator only): raw weights, plain sum, no normalization', () => {
  it('extra_input_count = MUL + ADI with weights 1,1 is a simple sum of counts', () => {
    expect(combine({ numerator: [item(3, 1), item(2, 1)] })).toEqual({ status: 'ok', value: 5 });
  });

  it('weights are used as entered (not scaled to sum 1)', () => {
    expect(combine({ numerator: [item(2, 2), item(1, 3)] })).toEqual({ status: 'ok', value: 7 });
    expect(combine({ numerator: [item(2, 20), item(1, 30)] })).toEqual({ status: 'ok', value: 70 });
  });

  it('entered 0 = 0: that item contributes nothing', () => {
    expect(combine({ numerator: [item(9, 0), item(4, 1)] })).toEqual({ status: 'ok', value: 4 });
  });

  it('a blank weight counts as 0 when the side has several items', () => {
    expect(combine({ numerator: [item(9, undefined), item(4, 1)] })).toEqual({ status: 'ok', value: 4 });
    expect(combine({ numerator: [item(9, null), item(4, 1)] })).toEqual({ status: 'ok', value: 4 });
  });

  it('all denominator weights 0 or blank -> the numerator is used alone as a simple sum', () => {
    expect(combine({ numerator: [item(3, 1), item(2, 1)], denominator: [item(100, 0), item(50, null)] })).toEqual({ status: 'ok', value: 5 });
    expect(combine({ numerator: [item(3, 2), item(2, 1)], denominator: [item(100, 0)] })).toEqual({ status: 'ok', value: 8 });
  });
});

describe('pass-through', () => {
  it('one connection passes the value through; the weight is ignored', () => {
    expect(combine({ numerator: [item(0.42)] })).toEqual({ status: 'ok', value: 0.42 });
    expect(combine({ numerator: [item(0.42, 7)] })).toEqual({ status: 'ok', value: 0.42 });
    expect(combine({ numerator: [item(0.42, 0)] })).toEqual({ status: 'ok', value: 0.42 });
  });

  it('a missing value passes through as insufficient', () => {
    expect(combine({ numerator: [item(null)] })).toEqual({ status: 'insufficient', value: null });
  });

  it('a rate with one numerator and one denominator item divides them (blank weights = 1)', () => {
    expect(combine({ numerator: [item(3)], denominator: [item(12)] })).toEqual({ status: 'ok', value: 0.25 });
  });
});

describe('zero handling and insufficient data', () => {
  it('data denominator 0 -> insufficient, never NaN or Infinity', () => {
    const r = combine({ numerator: [item(3)], denominator: [item(0)] });
    expect(r).toEqual({ status: 'insufficient', value: null });
    const r2 = combine({ numerator: [item(3, 1), item(4, 1)], denominator: [item(0, 1), item(0, 1)] });
    expect(r2).toEqual({ status: 'insufficient', value: null });
  });

  it('numerator 0 over a positive denominator is a real 0', () => {
    expect(combine({ numerator: [item(0)], denominator: [item(10)] })).toEqual({ status: 'ok', value: 0 });
  });

  it('every numerator weight 0 -> unset (weights not set), not 0', () => {
    expect(combine({ numerator: [item(3, 0), item(4, 0)] }).status).toBe('unset');
    expect(combine({ numerator: [item(3, 0), item(4, 0)], denominator: [item(1, 1)] }).status).toBe('unset');
  });

  it('a denominator item that has weight 0 does not count as missing even without a value', () => {
    expect(combine({ numerator: [item(6, 1)], denominator: [item(3, 1), item(null, 0)] })).toEqual({ status: 'ok', value: 2 });
  });
});

describe('missing values', () => {
  it("default policy 'insufficient': an item with weight > 0 but no value makes the result insufficient", () => {
    expect(combine({ numerator: [item(1, 1), item(null, 1)] }).status).toBe('insufficient');
    expect(combine({ numerator: [item(1, 1), item(null, 0)] })).toEqual({ status: 'ok', value: 1 });
  });

  it("policy 'skip': leaves the item out and renormalizes the rest", () => {
    const r = combine({ numerator: [item(10, 1), item(null, 1), item(20, 2)], denominator: [item(1, 1)] }, { missingValue: 'skip' });
    expect(r.value).toBeCloseTo((10 * (1 / 3) + 20 * (2 / 3)), 12);
    expect(combine({ numerator: [item(null, 1), item(null, 1)] }, { missingValue: 'skip' }).status).toBe('insufficient');
  });

  it('rejects an unknown policy', () => {
    expect(() => combine({ numerator: [item(1)] }, { missingValue: 'guess' })).toThrow(TypeError);
  });
});

describe('input checks', () => {
  it('rejects negative, non-finite or non-number weights and an empty numerator', () => {
    expect(() => combine({ numerator: [item(1, -1), item(2, 1)] })).toThrow(TypeError);
    expect(() => combine({ numerator: [item(1, NaN), item(2, 1)] })).toThrow(TypeError);
    expect(() => combine({ numerator: [item(1, '2'), item(2, 1)] })).toThrow(TypeError);
    expect(() => combine({ numerator: [] })).toThrow(TypeError);
    expect(() => combine({ numerator: [{ value: 'x' }] })).toThrow(TypeError);
  });

  it('effectiveWeights: blank = 1 for a one-item side, otherwise 0', () => {
    expect(effectiveWeights([item(1)])).toEqual([1]);
    expect(effectiveWeights([item(1), item(2, 5)])).toEqual([0, 5]);
  });
});
