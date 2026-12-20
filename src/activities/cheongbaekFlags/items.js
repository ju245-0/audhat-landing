// Cheongbaek flags (청기백기, id cheongbaek_flags): instruction generator. Plain-JS port of
// legacy_python/activities/cheongbaek_flags/items.py (same seed -> same instructions as Python).
// Four instruction kinds (single / compound / neg_action / pure_neg); the four keys (blue up/down, white up/down) are used equally often.
import { PyRandom } from '../../stimuli/pyRandom.js';
import { pyRound } from '../pyMath.js';

export const ACTIONS = ['bu', 'bd', 'wu', 'wd']; // blue up, blue down, white up, white down
const PARTS = { bu: ['blue', 'up'], bd: ['blue', 'down'], wu: ['white', 'up'], wd: ['white', 'down'] };
const FLAG_WORD = { blue: '청기', white: '백기' };
const VERB_STEM = { up: '올리', down: '내리' };
const FINAL_GO = { up: '올려', down: '내려' };
export const splitAction = (a) => PARTS[a];

function forms(direction, final) {
  const stem = VERB_STEM[direction];
  return final ? [FINAL_GO[direction], `${stem}지 마`] : [`${stem}고`, `${stem}지 말고`];
}
const commonPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n += 1; return n; };

/** spec = [[action, negated], ...] (1 or 2 parts). Syllable positions count characters without spaces (Korean: 1 char = 1 syllable). */
export function buildItem(spec) {
  const pieces = [];
  let parts = [];
  let offset = 0;
  spec.forEach(([action, negated], i) => {
    const [flag, direction] = splitAction(action);
    const [go, nogo] = forms(direction, i === spec.length - 1);
    const head = `${FLAG_WORD[flag]} `;
    const start = offset + head.length;
    const decisionChar = start + commonPrefix(go, nogo);
    const text = head + (negated ? nogo : go);
    pieces.push(text);
    parts.push({ action, negated, text, decisionSyllable: -1, decisionChar });
    offset += text.length + 1;
  });
  const full = pieces.join(' ');
  const syllableAt = [];
  let count = 0;
  for (const ch of full) { syllableAt.push(count); if (ch !== ' ') count += 1; }
  parts = parts.map((p) => ({ ...p, decisionSyllable: syllableAt[p.decisionChar] }));
  const negs = parts.map((p) => p.negated);
  let kind;
  if (parts.length === 1) kind = negs[0] ? 'pure_neg' : 'single';
  else kind = negs.some(Boolean) ? 'neg_action' : 'compound';
  const itemId = parts.map((p) => (p.negated ? '!' : '') + p.action).join(';');
  return {
    itemId, kind, text: full, parts, nSyllables: count,
    expected: parts.filter((p) => !p.negated).map((p) => p.action),
    forbidden: parts.filter((p) => p.negated).map((p) => p.action),
  };
}

/** Same naming as the legacy clip ids: cbf_ + id with "!" -> "n_", ";" -> "__". */
export function clipIdOf(item) {
  return `cbf_${item.itemId.replace(/!/g, 'n_').replace(/;/g, '__')}`.replace(/[^a-z_]/g, '-');
}

function kindCounts(n, negationRatio, compoundRatio) {
  const neg = pyRound(n * negationRatio);
  const compound = pyRound(n * compoundRatio);
  const negAction = Math.floor(neg / 2);
  const pureNeg = neg - negAction;
  const single = n - neg - compound;
  if (single < 0) throw new RangeError('negation ratio + compound ratio is over 1');
  return { single, compound, neg_action: negAction, pure_neg: pureNeg };
}

export function generate(n, negationRatio, compoundRatio, seed) {
  const rng = new PyRandom(seed);
  const counts = kindCounts(n, negationRatio, compoundRatio);
  const kinds = Object.entries(counts).flatMap(([k, c]) => Array(c).fill(k));
  rng.shuffle(kinds);
  const used = Object.fromEntries(ACTIONS.map((a) => [a, 0]));
  const pick = (excludeFlag = null) => {
    const pool = ACTIONS.filter((a) => excludeFlag === null || splitAction(a)[0] !== excludeFlag);
    const low = Math.min(...pool.map((a) => used[a]));
    const choice = rng.choice(pool.filter((a) => used[a] === low));
    used[choice] += 1;
    return choice;
  };
  const items = [];
  let prevText = null;
  for (const kind of kinds) {
    let item = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const snapshot = { ...used };
      let spec;
      if (kind === 'single') spec = [[pick(), false]];
      else if (kind === 'pure_neg') spec = [[pick(), true]];
      else {
        const first = pick();
        const second = pick(splitAction(first)[0]);
        spec = [[first, kind === 'neg_action'], [second, false]];
      }
      item = buildItem(spec);
      if (item.text !== prevText) break;
      Object.assign(used, snapshot); // same instruction twice in a row: undo and draw again
    }
    items.push(item);
    prevText = item.text;
  }
  return items;
}

/** Fixed practice instructions (one single, one negated, two compound). count = how many to use. */
export function practiceItems(count = 4) {
  const base = [[['bu', false]], [['wd', true]], [['bd', false], ['wu', false]], [['bu', true], ['wd', false]]];
  return base.map(buildItem).slice(0, count);
}

/**
 * The TWO practice problems (step 5 part 10). Each problem is a short run of two instructions at the normal pace, so the second
 * instruction also shows "the next instruction ends the previous one". Together they cover every case type of the activity:
 *   single ........ "청기 올려" (bu), "청기 내리고 ..." part of a compound, ...
 *   problem 1 = [ single bu "청기 올려",  compound (bd, wu) "청기 내리고 백기 올려" ]
 *   problem 2 = [ neg_action (!bu, wd) "청기 올리지 말고 백기 내려",  pure_neg (!wu) "백기 올리지 마" ]
 * All four keys (blue up / down, white up / down), both flags in a negation, all four instruction kinds (single, compound, neg_action,
 * pure_neg), a two-key order and a "do not press" instruction occur. (practiceItems above is the legacy list and stays for the parity test.)
 */
export function practiceProblems() {
  return [
    [[['bu', false]], [['bd', false], ['wu', false]]].map(buildItem),
    [[['bu', true], ['wd', false]], [['wu', true]]].map(buildItem),
  ];
}

export function allItems() {
  const out = [...ACTIONS.map((a) => buildItem([[a, false]])), ...ACTIONS.map((a) => buildItem([[a, true]]))];
  for (const a of ACTIONS) for (const b of ACTIONS) {
    if (splitAction(a)[0] !== splitAction(b)[0]) { out.push(buildItem([[a, false], [b, false]])); out.push(buildItem([[a, true], [b, false]])); }
  }
  return out;
}
