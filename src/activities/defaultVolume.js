// Default blocks x items per block: the configured value (src/config/defaultVolumes.json) when there is one, otherwise the time-budget fit.
// Cut to the stimulus pool (capacity) the same way the settings screen does: a 1-item block stays, blocks are reduced first.
import base from '../config/defaultVolumes.json';
import step7 from '../config/defaultVolumesStep7.json';
import { fitVolume } from './timeBudget.js';

const { _comment: _a, ...baseVolumes } = base; // eslint-disable-line no-unused-vars
const { _comment: _b, ...step7Volumes } = step7; // eslint-disable-line no-unused-vars
const volumes = { ...baseVolumes, ...step7Volumes }; // step 7 file laid over the earlier one (the earlier file is not edited)

// targetSeconds (optional, from a day schedule row that fixes the day's total): the time fit with that target replaces the fixed volume
export function defaultVolume(budget, activityId, { itemStimulusS, capacity = null, clips = null, targetSeconds = null } = {}) {
  const v = volumes[activityId];
  if (!v || targetSeconds !== null) { const f = fitVolume(budget, activityId, { itemStimulusS, capacity, clips, ...(targetSeconds !== null ? { targetSeconds } : {}) }); return { blocks: f.blocks, itemsPerBlock: f.itemsPerBlock }; }
  let { blocks, itemsPerBlock } = v;
  if (capacity !== null) {
    itemsPerBlock = Math.max(1, Math.min(itemsPerBlock, capacity));
    blocks = Math.max(1, Math.min(blocks, Math.floor(capacity / itemsPerBlock)));
  }
  return { blocks, itemsPerBlock };
}
