// Port of legacy_python/activities/dictation/session_ordering.py: difficulty levels are mixed evenly through the session by round robin.
// Each level's sentences are shuffled (levels in order of first appearance, like the Python dict), then one sentence of each level is taken in turn.
import { PyRandom } from '../../stimuli/pyRandom.js';

/** @param {Array<{difficulty_level:number}>} sentences  @param {PyRandom} rng */
export function buildBalancedOrder(sentences, rng) {
  const groups = new Map();
  for (const s of sentences) {
    if (!groups.has(s.difficulty_level)) groups.set(s.difficulty_level, []);
    groups.get(s.difficulty_level).push(s);
  }
  for (const group of groups.values()) rng.shuffle(group);
  const levels = [...groups.keys()].sort((a, b) => a - b);
  const ordered = [];
  while (levels.some((l) => groups.get(l).length > 0)) {
    for (const l of levels) if (groups.get(l).length > 0) ordered.push(groups.get(l).pop());
  }
  return ordered;
}

export const orderForSeed = (sentences, seed) => buildBalancedOrder(sentences, new PyRandom(seed));
