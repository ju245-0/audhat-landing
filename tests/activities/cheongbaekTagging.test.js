import { describe, it, expect } from 'vitest';
import { buildItem } from '../../src/activities/cheongbaekFlags/items.js';
import { tagInstructions, removeChatter } from '../../src/activities/cheongbaekFlags/tagging.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { CORRECT_TAGS, ERROR_TAGS, AUXILIARY_TAGS } from '../../src/scoring_v3/constants.js';

const S = { chatterMs: 30, intervalMs: 4000 };
const mk = (spec, onsetMs, decision = 600) => {
  const it = buildItem(spec);
  return { ...it, onsetMs, decisionMs: it.parts.map((_, i) => decision + i * 1000), decisionSource: 'estimate' };
};
const p = (key, t) => ({ key, timeStamp: t });
const tags = (items, presses) => tagInstructions(items, presses, S, { trialId: 'b1' }).map((u) => u.tags.join('+'));

const single = (a, onset) => mk([[a, false]], onset);
const negOnly = (a, onset) => mk([[a, true]], onset);
const pair = (a, b, onset, negFirst = false) => mk([[a, negFirst], [b, false]], onset);

describe('cheongbaek tag mapping (PROVISIONAL)', () => {
  it('the right key is COR, no key is OMI', () => {
    const items = [single('bu', 0), single('wd', 4000)];
    expect(tags(items, [p('bu', 1500), p('wd', 5200)])).toEqual(['COR', 'COR']);
    expect(tags(items, [])).toEqual(['OMI', 'OMI']);
  });
  it('flag, direction and both wrong -> FLG / DIR / FLD', () => {
    const items = [single('bu', 0), single('bu', 4000), single('bu', 8000)];
    expect(tags(items, [p('wu', 1000), p('bd', 5000), p('wd', 9000)])).toEqual(['FLG', 'DIR', 'FLD']);
  });
  it('two keys in swapped order -> ORD; right first key then nothing -> SHT; right first key then a wrong one -> mismatch', () => {
    const a = pair('bu', 'wd', 0);
    expect(tags([a], [p('wd', 1000), p('bu', 1500)])).toEqual(['ORD']);
    expect(tags([a], [p('bu', 1000)])).toEqual(['SHT']);
    expect(tags([a], [p('bu', 1000), p('wu', 1500)])).toEqual(['DIR']);
  });
  it('a forbidden key -> COM (NEG vs COM undecided: COM); any press on a pure negation -> COM; no press on it -> CRJ', () => {
    expect(tags([negOnly('bu', 0)], [])).toEqual(['CRJ']);
    expect(tags([negOnly('bu', 0)], [p('bu', 1500)])).toEqual(['COM']);
    expect(tags([negOnly('bu', 0)], [p('wd', 1500)])).toEqual(['COM']);
    const na = pair('bu', 'wd', 0, true); // do NOT press blue-up, press white-down
    expect(tags([na], [p('wd', 1500)])).toEqual(['COR']);
    expect(tags([na], [p('bu', 1500), p('wd', 2000)])).toEqual(['COM']);
  });
  it('a key the previous instruction still needs, pressed at the start of the next window -> previous LAT, next aux CRY', () => {
    const items = [single('bu', 0), single('wd', 4000)];
    const units = tagInstructions(items, [p('bu', 4100), p('wd', 5000)], S, { trialId: 'b1' });
    expect(units.map((u) => u.tags)).toEqual([['LAT'], ['COR', 'CRY']]);
  });
  it('the next instruction own key is not mistaken for a late key', () => {
    const items = [single('bu', 0), single('bu', 4000)];
    expect(tags(items, [p('bu', 4100)])).toEqual(['OMI', 'COR']);
  });
  it('extra presses beyond the needed count -> aux MUL, the instruction stays correct', () => {
    expect(tags([single('bu', 0)], [p('bu', 1000), p('bu', 1500)])).toEqual(['COR+MUL']);
  });
  it('a press before the first onset or after the last window -> aux ADI', () => {
    const items = [single('bu', 1000), single('bd', 5000)];
    expect(tags(items, [p('wu', 500), p('bu', 2000), p('bd', 6000), p('wd', 9500)])[0]).toBe('COR+ADI');
    expect(tags(items, [p('bu', 2000), p('bd', 6000), p('wd', 9500)])[1]).toBe('COR+ADI');
  });
  it('chatter (same key within 30 ms) is dropped; pad keys that are not flag keys are not answers', () => {
    expect(removeChatter([p('bu', 100), p('bu', 120), p('bu', 200)], 30).map((x) => x.timeStamp)).toEqual([100, 200]);
    expect(tags([single('bu', 0)], [p('bu', 1000), p('bu', 1010), p('t', 1100), p('s', 1200)])).toEqual(['COR']);
  });
  it('reaction time is measured from the decision point, and an early correct press is flagged but stays COR', () => {
    const u = tagInstructions([single('bu', 1000)], [p('bu', 2000)], S, { trialId: 'b1' })[0];
    expect(u.measures.rt_ms).toBe(400); // onset 1000 + decision 600 = 1600
    expect(u.attrs.early).toBe(false);
    const e = tagInstructions([single('bu', 1000)], [p('bu', 1300)], S, { trialId: 'b1' })[0];
    expect(e.tags).toEqual(['COR']);
    expect(e.attrs.early).toBe(true);
  });
  it('units are valid for scoring_v3, use registered tags only, never INP, and practice is flagged', () => {
    const items = [single('bu', 0), pair('bu', 'wd', 4000), negOnly('wu', 8000)];
    const units = tagInstructions(items, [p('bu', 1000), p('wd', 5000), p('bu', 5500), p('wu', 9000), p('bu', 12500)], S, { trialId: 'x', practice: true });
    const all = [...CORRECT_TAGS, ...ERROR_TAGS, ...AUXILIARY_TAGS];
    for (const u of units) { expect(() => validateUnit(u)).not.toThrow(); u.tags.forEach((t) => expect(all).toContain(t)); expect(u.practice).toBe(true); }
    expect(units.flatMap((u) => u.tags)).not.toContain('INP');
  });
});
