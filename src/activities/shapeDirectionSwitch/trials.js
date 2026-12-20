// Shape / direction switch (모양 방향 바꾸기): trial generator. Plain-JS port of
// legacy_python/activities/shape_direction_switch/trials.py (same seed -> same trials as Python).
import { PyRandom } from '../../stimuli/pyRandom.js';

export const RULES = ['shape', 'direction'];
export const SHAPES = ['triangle', 'square'];
export const DIRECTIONS = ['up', 'down'];
export const SHAPE_WORD = { square: '네모', triangle: '세모' };
export const DIRECTION_WORD = { up: '위', down: '아래' };
export const KEY_OF_SHAPE = { triangle: 't', square: 's' };
export const KEY_OF_DIRECTION = { up: 'wu', down: 'wd' };
export const RULE_OF_KEY = { t: 'shape', s: 'shape', wu: 'direction', wd: 'direction' };

// Generator settings copied from the legacy config (PROVISIONAL; passed in, these are only the defaults).
export const DEFAULT_GENERATOR_SETTINGS = Object.freeze({
  repeatCueRatio: 0.3, minSwitches: 2, betweenCuesRange: [2, 5], betweenCuesFixed: 4, generationMaxAttempts: 500,
  practicePhaseTrials: { shape_only: 4, direction_only: 4, mixed: 4 },
});

const keyUnder = (t, rule) => (rule === 'shape' ? KEY_OF_SHAPE[t.shape] : KEY_OF_DIRECTION[t.direction]);
const makeTrial = (index, rule, cueRule, cueType, position, shape, direction, practice = false, phase = null) => {
  const t = { index, rule, cueRule, cueType, position, shape, direction, practice, phase };
  return { ...t, stimulusWord: `${SHAPE_WORD[shape]} ${DIRECTION_WORD[direction]}`, correct: keyUnder(t, rule) };
};
export const keyUnderRule = keyUnder;

/** Python's infinite generator: shuffle the four combos (lazily, at first use), hand them out in order, shuffle again. */
function stimulusPool(rng) {
  const combos = SHAPES.flatMap((s) => DIRECTIONS.map((d) => [s, d]));
  let i = combos.length;
  return () => {
    if (i >= combos.length) { rng.shuffle(combos); i = 0; }
    const c = combos[i]; i += 1;
    return c;
  };
}

function segmentLengths(total, mode, rng, s) {
  const out = [];
  let left = total;
  while (left > 0) {
    const [lo, hi] = s.betweenCuesRange;
    const n = Math.min(mode === 'fixed4' ? s.betweenCuesFixed : lo + rng.randbelow(hi - lo + 1), left);
    out.push(n);
    left -= n;
  }
  return out;
}

function rulesFor(segments, rng, repeatRatio) {
  const rules = [rng.choice(RULES)];
  for (let i = 0; i < segments - 1; i += 1) {
    if (rng.random() < repeatRatio) rules.push(rules[rules.length - 1]);
    else rules.push(rules[rules.length - 1] === 'shape' ? 'direction' : 'shape');
  }
  return rules;
}

/** cueInterval = 'fixed4' | 'random2_5'. Draws again until the conditions (switches, rule balance, a repeat cue) hold. */
export function generate(nTrials, cueInterval, seed, s = DEFAULT_GENERATOR_SETTINGS) {
  const rng = new PyRandom(seed);
  let lengths = null;
  let rules = null;
  for (let attempt = 0; attempt < s.generationMaxAttempts; attempt += 1) {
    lengths = segmentLengths(nTrials, cueInterval, rng, s);
    rules = rulesFor(lengths.length, rng, s.repeatCueRatio);
    let switches = 0; let repeats = 0;
    for (let i = 1; i < rules.length; i += 1) { if (rules[i - 1] !== rules[i]) switches += 1; else repeats += 1; }
    const counts = Object.fromEntries(RULES.map((r) => [r, lengths.reduce((n, len, i) => n + (rules[i] === r ? len : 0), 0)]));
    const need = Math.min(s.minSwitches, lengths.length - 1);
    if (switches < need || Math.abs(counts.shape - counts.direction) > Math.max(...lengths)) { lengths = null; continue; }
    if (lengths.length >= 5 && repeats === 0) { lengths = null; continue; }
    break;
  }
  if (lengths === null) throw new Error('could not build trials that satisfy the conditions');
  const pools = Object.fromEntries(RULES.map((r) => [r, stimulusPool(rng)]));
  const trials = [];
  lengths.forEach((n, si) => {
    const rule = rules[si];
    const cueType = si === 0 ? 'initial' : (rule === rules[si - 1] ? 'repeat' : 'switch');
    for (let pos = 0; pos < n; pos += 1) {
      const [shape, direction] = pools[rule]();
      trials.push(makeTrial(trials.length, rule, pos === 0 ? rule : null, pos === 0 ? cueType : null, pos, shape, direction));
    }
  });
  return trials;
}

/**
 * The FOUR practice problems (step 5 part 10), in this order: rule "방향" with "세모 위" and "네모 아래", then rule "모양" with
 * "네모 위" and "세모 아래". Every problem plays its rule cue first, then the stimulus. [ASSUMPTION] the second problem of a rule repeats
 * the cue so that each problem can be answered (and shown on the result screen) on its own. Flagged practice (left out of every calculation).
 * (practiceTrials below is the legacy list and stays for the parity test.)
 */
export function fixedPracticeTrials() {
  return [
    makeTrial(0, 'direction', 'direction', 'initial', 0, 'triangle', 'up', true, 'fixed'),
    makeTrial(1, 'direction', 'direction', 'repeat', 0, 'square', 'down', true, 'fixed'),
    makeTrial(2, 'shape', 'shape', 'switch', 0, 'square', 'up', true, 'fixed'),
    makeTrial(3, 'shape', 'shape', 'repeat', 0, 'triangle', 'down', true, 'fixed'),
  ];
}

/** Practice: shape rule only -> direction rule only -> mixed. Flagged practice (left out of every calculation). */
export function practiceTrials(seed, s = DEFAULT_GENERATOR_SETTINGS) {
  const rng = new PyRandom(seed);
  const out = [];
  const pool = stimulusPool(rng);
  const add = (rule, n, phase, cueType) => {
    for (let pos = 0; pos < n; pos += 1) {
      const [shape, direction] = pool();
      out.push(makeTrial(out.length, rule, pos === 0 ? rule : null, pos === 0 ? cueType : null, pos, shape, direction, true, phase));
    }
  };
  const { shape_only: n1, direction_only: n2, mixed: n3 } = s.practicePhaseTrials;
  add('shape', n1, 'shape_only', 'initial');
  add('direction', n2, 'direction_only', 'initial');
  const half = Math.floor(n3 / 2);
  add('shape', half, 'mixed', 'initial');
  add('direction', n3 - half, 'mixed', 'switch');
  return out;
}
