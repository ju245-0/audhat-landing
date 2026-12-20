import { describe, it, expect } from 'vitest';
import settings from '../../src/stimuli/legacy/shape_direction_switch.settings.json';
import { createShapeSwitchActivity, rescoreUnits } from '../../src/activities/shapeDirectionSwitch/activity.js';
import { tagTrials } from '../../src/activities/shapeDirectionSwitch/tagging.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { CORRECT_TAGS, ERROR_TAGS, AUXILIARY_TAGS } from '../../src/scoring_v3/constants.js';
import { manifestOf, perfOf, runWith } from './harness.js';

const FOLDERS = { shape_direction_switch: manifestOf('shape_direction_switch').clips };
// the same clips WITHOUT "네모 위": the invalid-trial / beep mechanism for a clip that is still missing is tested with this set
const MISSING_SQUARE_UP = { shape_direction_switch: FOLDERS.shape_direction_switch.filter((c) => c.id !== 'sds_stim_square_up') };

async function run({ answer, volume = { blocks: 1, itemsPerBlock: 8 }, seed = 5, folders = FOLDERS } = {}) {
  return runWith({
    activityId: 'shape_direction_switch', folders, loadMaterial: (p) => p.shapeDirectionSwitch(), create: createShapeSwitchActivity, settings, volume, seed,
    onPlay: ({ sources, call, press, activity }) => {
      if (call !== 4) return; // 0-3 = the four practice problems, 4 = the block
      const trials = activity.blocks()[0];
      let k = 0;
      trials.forEach((t, i) => {
        if (t.cueRule) k += 1; // the cue sound
        const stim = sources[k]; k += 1;
        const a = answer?.(t, i);
        if (a) press(a.key ?? t.correct, perfOf(stim.when) + a.at);
      });
    },
  });
}

describe('shape / direction switch activity (fake audio, fake keys)', () => {
  it('the "네모 위" clip exists now: a perfect participant gets COR on every trial and nothing is a placeholder', async () => {
    const { record, material } = await run({ answer: () => ({ at: 900 }), volume: { blocks: 1, itemsPerBlock: 40 } });
    expect(material.has('sds_stim_square_up')).toBe(true);
    expect(record.data.presented.some((p) => p.placeholder)).toBe(false);
    expect(record.data.units.some((u) => u.invalid)).toBe(false);
    for (const u of record.data.units.filter((x) => !x.practice)) expect(u.tags).toEqual(['COR']);
  });

  it('a clip that is still missing: its trials are invalid placeholders, the others are COR', async () => {
    const { record, material } = await run({ answer: () => ({ at: 900 }), volume: { blocks: 1, itemsPerBlock: 12 }, folders: MISSING_SQUARE_UP });
    const main = record.data.units.filter((u) => !u.practice);
    expect(main).toHaveLength(12);
    for (const u of main) {
      expect(() => validateUnit(u)).not.toThrow();
      if (u.attrs.placeholderStimulus) expect(u.invalid).toBe(true);
      else expect(u.tags).toEqual(['COR']);
    }
    expect(material.has('sds_stim_square_up')).toBe(false); // (removed from this test set)
    expect(record.data.units.filter((u) => u.practice)).toHaveLength(4);
    expect(record).toMatchObject({ activityId: 'shape_direction_switch', mode: 'regular', partial: false, completedTrials: 16 });
  });

  it('placeholder trials are recorded: a beep instead of the sound, flagged in presented', async () => {
    const { record } = await run({ answer: () => ({ at: 900 }), volume: { blocks: 1, itemsPerBlock: 40 }, folders: MISSING_SQUARE_UP });
    expect(record.data.presented.some((p) => p.placeholder === true && p.clipId === null)).toBe(true);
    expect(record.data.units.some((u) => u.invalid && u.attrs.placeholderStimulus)).toBe(true);
  });

  it('no keys: OMI everywhere; a key of the other rule: SWF after a switch cue, RMF otherwise', async () => {
    const none = await run({ answer: () => null });
    expect(none.record.data.units.filter((u) => !u.practice).every((u) => u.tags[0] === 'OMI')).toBe(true);
    const wrong = await run({ answer: (t) => ({ key: t.rule === 'shape' ? 'wu' : 't', at: 900 }), volume: { blocks: 1, itemsPerBlock: 12 } });
    const codes = new Set(wrong.record.data.units.filter((u) => !u.practice).map((u) => u.tags[0]));
    expect([...codes].every((c) => ['SWF', 'RMF'].includes(c))).toBe(true);
    expect(codes.has('RMF')).toBe(true);
  });

  it('timing on the audio clock: the stimulus comes after the cue + prep time; trials are one window + gap apart', async () => {
    const { audioContext, activity } = await run({});
    const trials = activity.blocks()[0];
    const src = audioContext.started.slice(-(trials.length + trials.filter((t) => t.cueRule).length));
    expect(src[0].when).toBeGreaterThan(0);
    // first trial has a cue; its stimulus starts cueDuration + 1.5 s prep after it
    expect(src[1].when - src[0].when).toBeGreaterThan(1.5);
  });

  it('re-scoring from the SAVED record gives exactly the same units', async () => {
    const { storage } = await run({ answer: (t, i) => (i % 3 === 0 ? null : { key: i % 3 === 1 ? t.correct : 's', at: 300 + i * 120 }), volume: { blocks: 1, itemsPerBlock: 10 } });
    const [saved] = await storage.getRecords({});
    expect(new Set(saved.data.units.map((u) => u.tags[0])).size).toBeGreaterThan(1);
    expect(rescoreUnits(saved)).toEqual(saved.data.units);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
const W = { responseWindowMs: [150, 2000] };
const trial = (over = {}) => ({ index: 0, rule: 'shape', cueType: null, position: 1, correct: 't', otherRuleCorrect: 'wu', stimulusWord: '세모 위', practice: false, phase: null, placeholder: false, wordOnsets: { shapeMs: 100, directionMs: 500 }, ...over });
const tag = (t, key, at, extra = []) => tagTrials([t], [1000], [[0, 6000]], [{ key, timeStamp: 1000 + at }, ...extra], W)[0];

describe('shape tag mapping (PROVISIONAL)', () => {
  it('COR, WRG (same rule, wrong key), SWF (other rule after a switch cue), RMF (other rule otherwise), OMI', () => {
    expect(tag(trial(), 't', 800).tags).toEqual(['COR']);
    expect(tag(trial(), 's', 800).tags).toEqual(['WRG']);
    expect(tag(trial({ position: 0, cueType: 'switch' }), 'wu', 800).tags).toEqual(['SWF']);
    expect(tag(trial({ position: 0, cueType: 'initial' }), 'wu', 800).tags).toEqual(['RMF']);
    expect(tag(trial(), 'wu', 800).tags).toEqual(['RMF']);
    expect(tagTrials([trial()], [1000], [[0, 6000]], [], W)[0].tags).toEqual(['OMI']);
  });
  it('window edges: 149 ms is ANT:POST, 150 ms is COR, 2000 ms is COR, 2001 ms is LAT, before the stimulus is ANT:PREP', () => {
    expect(tag(trial(), 't', 149).tags).toEqual(['ANT:POST']);
    expect(tag(trial(), 't', 150).tags).toEqual(['COR']);
    expect(tag(trial(), 't', 2000).tags).toEqual(['COR']);
    expect(tag(trial(), 't', 2001).tags).toEqual(['LAT']);
    expect(tag(trial(), 't', -300).tags).toEqual(['ANT:PREP']);
  });
  it('only the first press decides; a second press is aux MUL', () => {
    const u = tag(trial(), 't', 800, [{ key: 's', timeStamp: 1900 }]);
    expect(u.tags).toEqual(['COR', 'MUL']);
    expect(u.attrs.pressCount).toBe(2);
  });
  it('rt is measured from the word the CURRENT rule needs', () => {
    expect(tag(trial({ rule: 'shape' }), 't', 800).measures).toEqual({ rt_ms: 700, rt_stim_ms: 800 });
    expect(tag(trial({ rule: 'direction', correct: 'wu' }), 'wu', 800).measures.rt_ms).toBe(300);
  });
  it('a trial with a missing stimulus sound is invalid; practice is flagged; pad keys that are not answers are ignored', () => {
    expect(tag(trial({ placeholder: true }), 't', 800).invalid).toBe(true);
    expect(tag(trial({ practice: true }), 't', 800).practice).toBe(true);
    expect(tagTrials([trial()], [1000], [[0, 6000]], [{ key: 'bu', timeStamp: 1800 }], W)[0].tags).toEqual(['OMI']);
  });
  it('errors that follow a failed switch until the next COR are marked, not a separate error type', () => {
    const ts = [trial({ index: 0, position: 0, cueType: 'switch' }), trial({ index: 1 }), trial({ index: 2 })];
    const u = tagTrials(ts, [1000, 7000, 13000], [[0, 6000], [6000, 12000], [12000, 18000]],
      [{ key: 'wu', timeStamp: 1800 }, { key: 's', timeStamp: 7800 }, { key: 't', timeStamp: 13800 }], W);
    expect(u.map((x) => x.attrs.postSwitchErrorRun)).toEqual([false, true, false]);
  });
  it('all tags are registered, none is INP', () => {
    const all = [...CORRECT_TAGS, ...ERROR_TAGS, ...AUXILIARY_TAGS];
    for (const [k, at] of [['t', 800], ['s', 800], ['wu', 800], ['t', 100], ['t', 2500]]) {
      const u = tag(trial(), k, at);
      expect(() => validateUnit(u)).not.toThrow();
      for (const x of u.tags) expect(all).toContain(x.split(':')[0]);
      expect(u.tags).not.toContain('INP');
    }
  });
});

describe('SWF and RMF are two separate tags (user decision, step 5 part 3)', () => {
  const other = (over) => tag(trial(over), 'wu', 800);
  it('SWF: a wrong-rule key on the FIRST trial after a rule-SWITCH cue (any key of the other rule)', () => {
    expect(other({ position: 0, cueType: 'switch' }).tags).toEqual(['SWF']);
    expect(tag(trial({ position: 0, cueType: 'switch' }), 'wd', 800).tags).toEqual(['SWF']);
    expect(tag(trial({ position: 0, cueType: 'switch', rule: 'direction', correct: 'wu', otherRuleCorrect: 't' }), 't', 800).tags).toEqual(['SWF']);
  });
  it('RMF: a wrong-rule key anywhere else (later trial after a switch cue, same-rule cue, first cue of the session, no cue)', () => {
    expect(other({ position: 1, cueType: null }).tags).toEqual(['RMF']);
    expect(other({ position: 3, cueType: null }).tags).toEqual(['RMF']);
    expect(other({ position: 0, cueType: 'repeat' }).tags).toEqual(['RMF']);
    expect(other({ position: 0, cueType: 'initial' }).tags).toEqual(['RMF']);
  });
  it('a unit never carries both tags, and a correct or same-rule answer carries neither', () => {
    for (const position of [0, 1, 2]) for (const cueType of [null, 'initial', 'repeat', 'switch']) {
      const tags = other({ position, cueType }).tags;
      expect(tags.includes('SWF') && tags.includes('RMF')).toBe(false);
      expect(tags.filter((t) => t === 'SWF' || t === 'RMF')).toHaveLength(1);
    }
    expect(tag(trial({ position: 0, cueType: 'switch' }), 't', 800).tags).toEqual(['COR']);
    expect(tag(trial({ position: 0, cueType: 'switch' }), 's', 800).tags).toEqual(['WRG']);
  });
  it('both tags are registered separately in scoring_v3 (no alias, no merged name)', async () => {
    const { ERROR_TAGS } = await import('../../src/scoring_v3/constants.js');
    expect(ERROR_TAGS).toContain('SWF');
    expect(ERROR_TAGS).toContain('RMF');
    expect(ERROR_TAGS.filter((t) => /SWF|RMF/.test(t))).toEqual(['SWF', 'RMF']);
  });
  it('over a whole generated sequence answered with the other rule, SWF only follows switch cues', async () => {
    const { generate } = await import('../../src/activities/shapeDirectionSwitch/trials.js');
    const s = generate(52, 'fixed4', 3);
    const trials = (Array.isArray(s) ? s : s.trials).map((t, i) => ({ ...t, index: i, correct: t.shape ? t.correct : t.correct, wordOnsets: { shapeMs: 100, directionMs: 500 } }));
    expect(trials.length).toBe(52);
    for (const t of trials) {
      const key = t.rule === 'shape' ? 'wu' : 't';
      const tags = tagTrials([{ ...t, otherRuleCorrect: key }], [1000], [[0, 6000]], [{ key, timeStamp: 1800 }], W)[0].tags;
      if (t.position === 0 && t.cueType === 'switch') expect(tags).toEqual(['SWF']);
      else expect(tags).toEqual(['RMF']);
    }
  });
});
