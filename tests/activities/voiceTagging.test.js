import { describe, it, expect } from 'vitest';
import { tagUtterances, removeDuplicatePresses } from '../../src/activities/voiceReaction/tagging.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { CORRECT_TAGS, ERROR_TAGS, AUXILIARY_TAGS } from '../../src/scoring_v3/constants.js';

const W = { hitEndMs: 800, lateEndMs: 1300, nextUtteranceMarginMs: 200, earlySuspectMs: 150, duplicatePressMs: 1 };
// utterance 0: first (never answered); 1: switch to the reference voice (O); 2: same speaker (no press); 3: switch to another voice (X); 4: last, no switch
const UTT = [
  { index: 0, isFirst: true, isTransition: false, correctAnswer: null },
  { index: 1, isFirst: false, isTransition: true, correctAnswer: 'O' },
  { index: 2, isFirst: false, isTransition: false, correctAnswer: null },
  { index: 3, isFirst: false, isTransition: true, correctAnswer: 'X' },
  { index: 4, isFirst: false, isTransition: false, correctAnswer: null },
];
const ONSETS = [1000, 4000, 7000, 10000, 13000]; // 3 s apart: caps are 2800 ms, so the 800 / 1300 ms windows apply
const press = (key, at) => ({ key, timeStamp: at });
const unitsFor = (presses, utt = UTT, onsets = ONSETS) => tagUtterances(utt, onsets, presses, W, { trialId: 'p1', scriptId: 's' });
const tagsOf = (units) => units.map((u) => u.tags.join('+'));

describe('tag mapping (PROVISIONAL)', () => {
  it('no presses: switch utterances are OMI, the others are CRJ', () => {
    expect(tagsOf(unitsFor([]))).toEqual(['CRJ', 'OMI', 'CRJ', 'OMI', 'CRJ']);
  });
  it('right key inside the hit window -> HIT, with the reaction time', () => {
    const u = unitsFor([press('t', 4500), press('s', 10600)]);
    expect(tagsOf(u)).toEqual(['CRJ', 'HIT', 'CRJ', 'HIT', 'CRJ']);
    expect(u[1].measures.rt_ms).toBe(500);
    expect(u[3].measures.rt_ms).toBe(600);
    expect(u[0].measures.rt_ms).toBeNull();
  });
  it('right key after hitEnd but inside lateEnd -> LAT (both edges: 800 is HIT, 801 is LAT, 1300 is LAT, 1301 is OMI + ADI)', () => {
    expect(unitsFor([press('t', 4800)])[1].tags).toEqual(['HIT']);
    expect(unitsFor([press('t', 4801)])[1].tags).toEqual(['LAT']);
    expect(unitsFor([press('t', 5300)])[1].tags).toEqual(['LAT']);
    expect(unitsFor([press('t', 5301)])[1].tags).toEqual(['OMI', 'ADI']);
  });
  it('wrong key -> WRG; wrong and late -> WRG + LAT', () => {
    expect(unitsFor([press('s', 4500)])[1].tags).toEqual(['WRG']);
    expect(unitsFor([press('s', 5000)])[1].tags).toEqual(['WRG', 'LAT']);
    expect(unitsFor([press('t', 10500)])[3].tags).toEqual(['WRG']); // answered O where X was right
  });
  it('a press on a non-switch utterance (also the first one) -> COM', () => {
    const u = unitsFor([press('t', 1500), press('s', 7500)]);
    expect(tagsOf(u)).toEqual(['COM', 'OMI', 'COM', 'OMI', 'CRJ']);
    expect(u[0].attrs.answer).toBe('O');
  });
  it('a second or later press inside the same judgment target -> aux MUL (the first press still decides)', () => {
    const u = unitsFor([press('t', 4500), press('t', 4700), press('s', 4900)]);
    expect(u[1].tags).toEqual(['HIT', 'MUL']);
    expect(u[1].attrs.pressCount).toBe(3);
    expect(u[1].measures.rt_ms).toBe(500);
  });
  it('a press that belongs to no target -> aux ADI: before the first onset, and after the window end', () => {
    expect(unitsFor([press('t', 500)])[0].tags).toEqual(['CRJ', 'ADI']);
    expect(unitsFor([press('t', 6500)])[1].tags).toEqual(['OMI', 'ADI']);
    expect(unitsFor([press('t', 7000 + 1400)])[2].tags).toEqual(['CRJ', 'ADI']);
  });
  it('INP is never used, and the other pad keys are not answers', () => {
    const u = unitsFor([press('t', 500), press('bu', 4300), press('wd', 7300), press('s', 10400)]);
    expect(u.flatMap((x) => x.tags)).not.toContain('INP');
    expect(tagsOf(u)).toEqual(['CRJ+ADI', 'OMI', 'CRJ', 'HIT', 'CRJ']);
  });
  it('the window end is capped by the next onset minus the margin (cap 600 ms here)', () => {
    const onsets = [0, 3000, 3800, 6000, 9000]; // utterance 2 starts 800 ms after utterance 1 -> cap = 600
    const u = unitsFor([press('t', 3000 + 700)], UTT, onsets);
    expect(u[1].tags).toEqual(['OMI', 'ADI']); // 700 ms is beyond the 600 ms cap
    expect(unitsFor([press('t', 3000 + 600)], UTT, onsets)[1].tags).toEqual(['HIT']);
  });
  it('a duplicate press (same key within 1 ms) is dropped, a real second press is not', () => {
    expect(removeDuplicatePresses([press('t', 100), press('t', 100.5), press('t', 102)], 1).map((p) => p.timeStamp)).toEqual([100, 102]);
    expect(unitsFor([press('t', 4500), press('t', 4500.4)])[1].tags).toEqual(['HIT']);
    expect(unitsFor([press('t', 4500), press('t', 4600)])[1].tags).toEqual(['HIT', 'MUL']);
  });
  it('early suspect (reaction faster than 150 ms) is kept as an attribute, not a tag', () => {
    const u = unitsFor([press('t', 4100)]);
    expect(u[1].attrs.earlySuspect).toBe(true);
    expect(u[1].tags).toEqual(['HIT']);
    expect(unitsFor([press('t', 4150)])[1].attrs.earlySuspect).toBe(false);
  });
  it('every unit is valid for scoring_v3 and uses only registered tags; practice units are flagged', () => {
    const presses = [press('t', 500), press('t', 4500), press('t', 4600), press('s', 7500), press('s', 10300), press('t', 13500)];
    const all = [...CORRECT_TAGS, ...ERROR_TAGS, ...AUXILIARY_TAGS];
    for (const u of unitsFor(presses)) {
      expect(() => validateUnit(u)).not.toThrow();
      for (const t of u.tags) expect(all).toContain(t);
    }
    expect(tagUtterances(UTT, ONSETS, [], W, { trialId: 'x', practice: true }).every((u) => u.practice)).toBe(true);
  });
  it('windows come from the settings object: changing hitEndMs changes the result', () => {
    const wide = tagUtterances(UTT, ONSETS, [press('t', 5000)], { ...W, hitEndMs: 1200 });
    expect(wide[1].tags).toEqual(['HIT']);
    expect(unitsFor([press('t', 5000)])[1].tags).toEqual(['LAT']);
  });
  it('unit ids are unique', () => {
    const ids = unitsFor([]).map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
