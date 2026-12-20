import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as cb from '../../src/activities/cheongbaekFlags/items.js';
import * as sd from '../../src/activities/shapeDirectionSwitch/trials.js';
import { pyRound } from '../../src/activities/pyMath.js';

const base = JSON.parse(readFileSync('tests/fixtures/python_stream_baseline.json', 'utf-8'));

describe('pyRound = Python round()', () => {
  it('halves go to even', () => {
    expect([0.5, 1.5, 2.5, 3.5, 2.4, 2.6].map(pyRound)).toEqual([0, 2, 2, 4, 2, 3]);
  });
});

describe('cheongbaek_flags generator parity with Python', () => {
  it('has baseline cases', () => expect(base.cheongbaek.length).toBe(28));
  for (const c of base.cheongbaek) {
    it(`seed ${c.seed}, n=${c.n}, neg=${c.neg}, comp=${c.comp}`, () => {
      const items = cb.generate(c.n, c.neg, c.comp, c.seed);
      expect(items.map((i) => i.itemId)).toEqual(c.items);
      expect(items.map((i) => i.text)).toEqual(c.texts);
      expect(items.map((i) => i.parts.map((p) => p.decisionSyllable))).toEqual(c.decisionSyllables);
      expect(items.map((i) => i.nSyllables)).toEqual(c.nSyllables);
    });
  }
  it('practice items are the same four', () => {
    expect(cb.practiceItems().map((i) => i.itemId)).toEqual(base.cheongbaek_practice);
  });
  it('all 24 possible instructions exist and have distinct clip ids', () => {
    const all = cb.allItems();
    expect(all).toHaveLength(24);
    expect(new Set(all.map(cb.clipIdOf)).size).toBe(24);
  });
});

describe('shape_direction_switch generator parity with Python', () => {
  it('has baseline cases', () => expect(base.shape.length).toBe(28));
  const row = (t) => [t.rule, t.cueRule, t.cueType, t.position, t.shape, t.direction];
  for (const c of base.shape) {
    it(`seed ${c.seed}, n=${c.n}, ${c.mode}`, () => {
      expect(sd.generate(c.n, c.mode, c.seed).map(row)).toEqual(c.trials);
    });
  }
  for (const c of base.shape_practice) {
    it(`practice seed ${c.seed}`, () => {
      expect(sd.practiceTrials(c.seed).map((t) => [...row(t), t.phase])).toEqual(c.trials);
    });
  }
  it('every trial knows its correct key', () => {
    for (const t of sd.generate(20, 'fixed4', 3)) expect(['t', 's', 'wu', 'wd']).toContain(t.correct);
  });
});
