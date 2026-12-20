// Block reward messages and the activity end message (legacy core/flow/rewards.py). Texts live in src/config/flowTexts.json.
// RewardPicker picks at random but never the same message twice in a row. rng() must return a number in [0, 1).
import timing from '../config/blockEndTiming.json';
import texts from '../config/flowTexts.json';
import { withOrdinals } from '../ui/ordinal.js';

export function createRewardPicker({ messages = texts.blockEnd.rewardMessages, rng = Math.random } = {}) {
  if (messages.length < 2) throw new RangeError('at least two reward messages are needed to avoid immediate repeats');
  let last = null;
  return {
    /** 1-based number of the phrase picked last (it names the reward clip) */
    get lastPhrase() { return last === null ? null : last + 1; },
    pick(completedBlocks) {
      const choices = messages.map((_, i) => i).filter((i) => i !== last);
      last = choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))];
      return withOrdinals(messages[last], completedBlocks); // "{M}번째" -> "첫 번째", "두 번째" ...
    },
  };
}

/**
 * How long the block-end message takes before 계속하기 may be pressed (legacy: the button waits for the end of the voice).
 * With a clip: its duration. Without: ESTIMATE = Hangul syllables / syllablesPerSecond + extraS (src/config/blockEndTiming.json).
 */
export function readingTimeMs(text, { clipMs = null, config = timing } = {}) {
  if (clipMs !== null && clipMs !== undefined) return Math.max(0, clipMs);
  const syllables = [...text].filter((c) => c >= '가' && c <= '힣').length;
  return Math.round((syllables / config.syllablesPerSecond + config.extraS) * 1000);
}

/** "{A} 활동을 마쳤습니다. 수고하셨습니다." (the same sentence for the last or any other activity; legacy does not announce the next one) */
export const activityEndMessage = (activityName) => texts.blockEnd.activityEnd.replace('{A}', activityName);
