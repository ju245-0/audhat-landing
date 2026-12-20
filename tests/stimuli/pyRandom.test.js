import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PyRandom } from '../../src/stimuli/pyRandom.js';

const baseline = JSON.parse(readFileSync('tests/fixtures/python_voice_problem_baseline.json', 'utf-8'));

describe('PyRandom matches Python random.Random', () => {
  for (const sample of baseline.rng) {
    it(`seed ${sample.seed}: random(), shuffle, choice, randbelow`, () => {
      let r = new PyRandom(sample.seed);
      expect([r.random(), r.random(), r.random()]).toEqual(sample.random);
      r = new PyRandom(sample.seed);
      expect(r.shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual(sample.shuffle10);
      expect([1, 2, 3, 4, 5].map(() => r.choice(['a', 'b', 'c']))).toEqual(sample.choice);
      r = new PyRandom(sample.seed);
      r.shuffle([...Array(10).keys()]); [1, 2, 3, 4, 5].forEach(() => r.choice(['a', 'b', 'c']));
      expect([2, 3, 5, 7, 100, 2 ** 20 + 1].map((n) => r.randbelow(n))).toEqual(sample.randbelow);
    });
  }
  it('is deterministic and rejects non-integer seeds', () => {
    expect(new PyRandom(5).random()).toBe(new PyRandom(5).random());
    expect(() => new PyRandom(1.5)).toThrow(TypeError);
  });
});
