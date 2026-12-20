import { describe, expect, it } from 'vitest';
import { generate } from '../src/activities/shapeDirectionSwitch/trials.js';
import { countSwitchEvents, ensureSwitches } from '../src/activities/shapeDirectionSwitch/blockRules.js';
import { tagTrials } from '../src/activities/shapeDirectionSwitch/tagging.js';
import settings from '../src/stimuli/legacy/shape_direction_switch.settings.json';
import rules from '../src/config/shapeBlockRules.json';
import defaults from '../src/config/defaultVolumes.json';

const G = settings.generator;
describe('every block has at least one switch event', () => {
  it('config: default 1; default volumes 4x15 and 3x12', () => {
    expect(rules.minSwitchesPerBlock).toBe(1);
    expect(defaults.cheongbaek_flags).toEqual({ blocks: 4, itemsPerBlock: 15 });
    expect(defaults.shape_direction_switch).toEqual({ blocks: 3, itemsPerBlock: 12 });
  });
  it('many seeds x sizes x cue modes: after the repair no block is without a switch event; the trial count never changes; reproducible', () => {
    let blocks = 0; let repaired = 0; let addedCues = 0;
    for (const mode of ['fixed4', 'random2_5']) {
      for (const n of [2, 3, 4, 5, 6, 8, 12, 13, 20]) {
        for (let seed = 0; seed < 200; seed += 1) {
          const raw = generate(n, mode, seed, G);
          const { trials, added } = ensureSwitches(raw, seed);
          blocks += 1; if (added) { repaired += 1; addedCues += added; }
          expect(trials, `${mode} n=${n} seed=${seed}`).toHaveLength(n);
          expect(countSwitchEvents(trials), `${mode} n=${n} seed=${seed}`).toBeGreaterThanOrEqual(1);
          expect(ensureSwitches(raw, seed).trials).toEqual(trials); // same seed, same block
          // the repair only adds repeat cues: rules, stimuli and the legacy cues stay
          trials.forEach((t, i) => { expect([t.rule, t.shape, t.direction]).toEqual([raw[i].rule, raw[i].shape, raw[i].direction]); if (raw[i].cueRule) expect(t.cueType).toBe(raw[i].cueType); });
        }
      }
    }
    console.info(`blocks checked ${blocks}, blocks that needed a repair ${repaired}, cues added ${addedCues}`);
    expect(repaired).toBeGreaterThan(0);
  });
  it('the default block (12 trials, fixed 4) needs no repair; a 3-trial block gets one repeat cue at a seeded position', () => {
    for (let seed = 0; seed < 50; seed += 1) expect(ensureSwitches(generate(12, 'fixed4', seed, G), seed).added).toBe(0);
    const raw = generate(3, 'fixed4', 7, G);
    expect(countSwitchEvents(raw)).toBe(0);
    const { trials, added } = ensureSwitches(raw, 7);
    expect(added).toBe(1);
    const k = trials.findIndex((t, i) => i > 0 && t.cueRule);
    expect(trials[k]).toMatchObject({ cueRule: trials[k].rule, cueType: 'repeat', position: 0 });
    expect(trials[k - 1].rule).toBe(trials[k].rule); // the same rule again
    expect(trials[0].position).toBe(0);
  });
  it('a block of one trial cannot have a switch event (no error, nothing added); minSwitches 2 adds two', () => {
    const one = generate(1, 'fixed4', 3, G);
    expect(ensureSwitches(one, 3)).toEqual({ trials: one, added: 0 });
    const { trials } = ensureSwitches(generate(4, 'fixed4', 3, G), 3, 2);
    expect(countSwitchEvents(trials)).toBe(2);
  });
  it('tags unchanged: an added (repeat) cue never gives SWF; a wrong-rule key after it is RMF', () => {
    const { trials } = ensureSwitches(generate(3, 'fixed4', 7, G), 7);
    const k = trials.findIndex((t, i) => i > 0 && t.cueRule);
    const t = { ...trials[k], practice: false, placeholder: false, otherRuleCorrect: trials[k].rule === 'shape' ? 'wu' : 't', wordOnsets: { shapeMs: 100, directionMs: 500 } };
    const key = trials[k].rule === 'shape' ? 'wu' : 't';
    const [u] = tagTrials([t], [1000], [[0, 6000]], [{ key, timeStamp: 1800 }], { responseWindowMs: [150, 2000] });
    expect(u.tags).toEqual(['RMF']);
  });
});
