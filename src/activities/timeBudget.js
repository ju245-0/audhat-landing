// Time budget: estimate how long an activity takes and pick blocks x items that fit the target (about 5 minutes).
// Pure functions: the config (src/config/activityTimeBudget.json) and the stimulus durations are passed in.
//
// estimated seconds = intro + practice
//                   + blocks * ( itemsPerBlock * (itemStimulusS + perItemFixedS + perItemGapS) + blockRewardS )
//                   + evaluation
// itemStimulusS = seconds of sound / screen time one item needs (from the real clip durations when known,
//                 otherwise the activity's defaultItemSeconds).

import clipPads from '../config/clipTimeBudget.json';

const activityConfig = (config, activityId) => {
  const a = config.activities?.[activityId];
  if (!a) throw new TypeError(`no time budget for activity "${activityId}"`);
  return { ...config.defaults, ...a };
};

/** Estimated total seconds for the given volume. */
/**
 * clips (optional): { guideS, rewardS, endS } = real clip durations in seconds; they replace the assumed intro / block reward / evaluation
 * times (see src/config/clipTimeBudget.json).
 */
export function estimateSeconds(config, activityId, { blocks, itemsPerBlock, itemStimulusS, clips = null } = {}) {
  if (!Number.isInteger(blocks) || blocks < 1) throw new RangeError('blocks must be an integer >= 1');
  if (!Number.isInteger(itemsPerBlock) || itemsPerBlock < 1) throw new RangeError('itemsPerBlock must be an integer >= 1');
  const a = activityConfig(config, activityId);
  const stimulus = itemStimulusS ?? a.defaultItemSeconds;
  const perItem = stimulus + (a.perItemFixedS ?? 0) + (a.perItemGapS ?? 0);
  const introS = clips ? clips.guideS + clipPads.introPadS : a.introS;
  const rewardS = clips ? clips.rewardS + clipPads.rewardPadS : a.blockRewardS;
  const evaluationS = clips ? clips.endS + clipPads.ratingS : a.evaluationS;
  return introS + a.practiceS + blocks * (itemsPerBlock * perItem + rewardS) + evaluationS;
}

/**
 * Pick blocks x items whose estimate is at most the target and closest to it.
 * Ties go to FEWER blocks. When even 1 x 1 is over the target it returns 1 x 1 with exceedsTarget true.
 * capacity: how many problems the stimulus pool has (null = no limit); blocks * itemsPerBlock never exceeds it.
 */
export function fitVolume(config, activityId, { itemStimulusS, capacity = null, targetSeconds = config.targetSeconds, clips = null } = {}) {
  const a = activityConfig(config, activityId);
  const maxBlocks = Math.min(a.maxBlocks ?? config.limits.maxBlocks, config.limits.maxBlocks);
  let best = null;
  for (let blocks = 1; blocks <= maxBlocks; blocks += 1) {
    for (let items = 1; items <= config.limits.maxItemsPerBlock; items += 1) {
      if (capacity !== null && blocks * items > capacity) break;
      const seconds = estimateSeconds(config, activityId, { blocks, itemsPerBlock: items, itemStimulusS, clips });
      if (seconds > targetSeconds) break;
      const better = best === null || seconds > best.estimatedSeconds || (seconds === best.estimatedSeconds && blocks < best.blocks);
      if (better) best = { blocks, itemsPerBlock: items, estimatedSeconds: seconds, exceedsTarget: false };
    }
  }
  if (best) return best;
  return { blocks: 1, itemsPerBlock: 1, estimatedSeconds: estimateSeconds(config, activityId, { blocks: 1, itemsPerBlock: 1, itemStimulusS, clips }), exceedsTarget: true };
}

/** "약 5분 0초" style label for the settings screen. */
export function formatEstimate(seconds) {
  const total = Math.round(seconds);
  return `약 ${Math.floor(total / 60)}분 ${total % 60}초`;
}
