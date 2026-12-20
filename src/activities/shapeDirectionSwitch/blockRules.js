// Switch guarantee for the blocks of shape_direction_switch (step 5 part 11), in the web activity layer.
// The ported legacy generator (trials.js generate) is NOT changed: it only guarantees rule CHANGES between cue segments, so a block that is
// one single segment (for example 2-4 trials with the fixed "cue every 4 trials" rule) has no cue after its first trial at all.
// Switch event (user decision) = a rule cue presented at a trial after the first trial of the block. A cue that repeats the same rule counts.
// Repair = re-present the rule cue before one trial without a cue; the trial's rule and stimulus stay, so the trial count and the stimuli do
// not change. The trial is chosen with a seeded RNG (reproducible for the same seed). The tags are unchanged: SWF only follows a cue of
// type 'switch' (a real rule change); an added cue has type 'repeat'.
import { PyRandom } from '../../stimuli/pyRandom.js';
import rules from '../../config/shapeBlockRules.json';

export const MIN_SWITCHES_PER_BLOCK = rules.minSwitchesPerBlock;

/** Number of rule cues after the first trial of the block. */
export const countSwitchEvents = (trials) => trials.reduce((n, t, i) => n + (i > 0 && t.cueRule ? 1 : 0), 0);

/**
 * @param {Array} trials   one block from generate()
 * @param {number} seed    the seed of this block (the repair draws from PyRandom(seed + 1000003))
 * @returns {{trials: Array, added: number}}
 */
export function ensureSwitches(trials, seed, minSwitches = MIN_SWITCHES_PER_BLOCK) {
  const need = Math.min(minSwitches, Math.max(0, trials.length - 1));
  let have = countSwitchEvents(trials);
  if (have >= need) return { trials, added: 0 };
  const rng = new PyRandom((seed + 1000003) >>> 0);
  const out = trials.map((t) => ({ ...t }));
  let added = 0;
  while (have < need) {
    const eligible = out.map((t, i) => i).filter((i) => i > 0 && !out[i].cueRule);
    const k = rng.choice(eligible);
    out[k].cueRule = out[k].rule;
    out[k].cueType = 'repeat'; // the same rule again (a real rule change would already be a cue of the generator)
    // positions count from the latest cue: renumber the trials from k on
    let pos = 0;
    for (let i = k; i < out.length && (i === k || !out[i].cueRule); i += 1) { out[i].position = pos; pos += 1; }
    have += 1; added += 1;
  }
  return { trials: out, added };
}
