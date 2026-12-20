import { describe, it, expect } from 'vitest';
import { selectRecordsForAggregation } from '../../src/records/select.js';

const r = (id, mode) => ({ id, ...(mode ? { mode } : {}) });
const all = [r('a', 'regular'), r('b', 'test'), r('c', 'demo'), r('d', 'check'), r('e')];

describe('selectRecordsForAggregation', () => {
  it('by default keeps only regular records (test, demo and check never aggregate)', () => {
    expect(selectRecordsForAggregation(all).map((x) => x.id)).toEqual(['a', 'e']);
  });
  it('one mode at a time can be asked for explicitly (trends are viewed per mode)', () => {
    expect(selectRecordsForAggregation(all, { includeModes: ['test'] }).map((x) => x.id)).toEqual(['b']);
    expect(selectRecordsForAggregation(all, { includeModes: ['demo', 'check'] }).map((x) => x.id)).toEqual(['c', 'd']);
  });
  it('does not change its input and rejects bad arguments', () => {
    const copy = JSON.stringify(all);
    selectRecordsForAggregation(all);
    expect(JSON.stringify(all)).toBe(copy);
    expect(() => selectRecordsForAggregation(all, { includeModes: ['oops'] })).toThrow(TypeError);
    expect(() => selectRecordsForAggregation('x')).toThrow(TypeError);
  });
});
