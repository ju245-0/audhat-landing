// Step 7: the default volume of the three text / speech activities gives about 5 minutes with the time estimate and the REAL clip lengths
// (src/config/defaultVolumesStep7.json is laid over defaultVolumes.json; every duration / answer-time number is an ASSUMPTION, see the report).
import { describe, expect, it } from 'vitest';
import { ACTIVITY_MODULES } from '../src/activities/registry.js';
import { budget } from '../src/activities/budgetConfig.js';
import { defaultVolume } from '../src/activities/defaultVolume.js';
import { estimateSeconds } from '../src/activities/timeBudget.js';
import { clipSeconds } from '../src/flow/flowSounds.js';
import { createStimulusProvider } from '../src/stimuli/provider.js';
import defaultVolumes from '../src/config/defaultVolumes.json';
import { manifestOf, stubLoader } from './activities/harness.js';

const FOLDERS = Object.fromEntries(['dictation', 'recall_answer', 'listening_in_noise', 'flow'].map((f) => [f, manifestOf(f).clips]));
const provider = (mode) => createStimulusProvider({ loader: stubLoader(FOLDERS), mode });

describe('default volumes and time estimates of the step 7 activities', () => {
  it('defaultVolumes.json was not changed (the step 7 file is laid over it)', () => {
    expect(Object.keys(defaultVolumes).filter((k) => !k.startsWith('_')).sort()).toEqual(['cheongbaek_flags', 'shape_direction_switch', 'song_word']);
  });
  for (const id of ['dictation', 'recall_answer', 'listening_in_noise']) {
    it(`${id}: the default volume fits the pool and gives about 5 minutes`, async () => {
      for (const mode of ['regular', 'demo']) {
        const p = provider(mode);
        const mod = ACTIVITY_MODULES[id];
        const material = await mod.load(p);
        const capacity = mod.capacity(material);
        expect(capacity, `${id} ${mode} pool`).toBeGreaterThanOrEqual(3);
        const itemStimulusS = mod.itemStimulusS(material);
        const clips = clipSeconds(await p.flowSounds(), id);
        expect(clips, `${id} flow clips`).not.toBeNull();
        const v = defaultVolume(budget, id, { itemStimulusS, capacity, clips });
        const seconds = estimateSeconds(budget, id, { ...v, itemStimulusS, clips });
        console.log(`${id} ${mode}: pool ${capacity}, ${v.blocks} x ${v.itemsPerBlock}, item ${itemStimulusS.toFixed(1)} s -> ${seconds.toFixed(0)} s`);
        // about 5 minutes, unless the stimulus pool is the limit (then the whole pool is used)
        if (v.blocks * v.itemsPerBlock < capacity) expect(seconds, `${id} ${mode}`).toBeGreaterThan(240);
        else expect(v.blocks * v.itemsPerBlock).toBe(capacity);
        expect(seconds, `${id} ${mode}`).toBeLessThan(360);
      }
    });
  }
});
