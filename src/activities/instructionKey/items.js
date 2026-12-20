// Instruction key (지시키 누르기, id instruction_key; audio folder cheonggi_baekgi): instruction DSL and session assembly.
// Port of the pure parts of legacy_python/activities/cheonggi_baekgi/items.py (parse, validity, structure, block composition).
// DSL example "F2,~J1,F3": press F twice, do NOT press J, press F three times. F = triangle (pad 5, "t"), J = square (pad 2, "s").
import { PyRandom } from '../../stimuli/pyRandom.js';

export const KEYS = ['F', 'J'];
export const PAD_OF = { F: 't', J: 's' };
const REPEAT_COUNTS = [1, 2, 3];
const ACTION_COUNTS = [2, 3];
const MAX_NEGATIONS = { 2: 1, 3: 2 };
const TOKEN = /^(~?)([FJ])([1-9])$/;
export const DEFAULT_PRACTICE_DSLS = ['F1,J2', '~F1,J2'];

export function parseDsl(dsl) {
  const instructions = dsl.split(',').map((raw) => {
    const m = TOKEN.exec(raw.trim());
    if (!m) throw new RangeError(`invalid instruction "${raw}" in "${dsl}"`);
    const count = Number(m[3]);
    if (!REPEAT_COUNTS.includes(count)) throw new RangeError(`instruction "${raw}" uses a count outside 1-3`);
    return { neg: m[1] === '~', key: m[2], count };
  });
  const canonical = instructions.map((i) => `${i.neg ? '~' : ''}${i.key}${i.count}`).join(',');
  const negations = instructions.filter((i) => i.neg).length;
  return {
    dsl: canonical, instructions, negations, positives: instructions.length - negations,
    structure: instructions.map((i) => (i.neg ? 'N' : 'P')).join('-'),
    /** presses needed per instruction (0 for a negated one) */
    required: instructions.map((i) => (i.neg ? 0 : i.count)),
  };
}

/** The key sequence a correct answer has: the keys of each instruction, one Space between instructions (a "do not press" instruction has no key). */
export function expectedKeys(item) {
  return item.instructions.flatMap((ins, i) => [...(i > 0 ? ['space'] : []), ...(ins.neg ? [] : Array(ins.count).fill(PAD_OF[ins.key]))]);
}

export function isValidItem(item) {
  const n = item.instructions.length;
  if (!ACTION_COUNTS.includes(n)) return false;
  if (item.positives < 1) return false;
  return item.negations <= MAX_NEGATIONS[n];
}

/** Items per block -> [condition, actions, negations, count] rows (positive / negation halves; legacy block_composition). */
export function blockComposition(itemsPerBlock) {
  if (!Number.isInteger(itemsPerBlock) || itemsPerBlock < 1) throw new RangeError('itemsPerBlock must be a positive integer');
  const positives = Math.floor(itemsPerBlock / 2);
  const negations = itemsPerBlock - positives;
  const base = Math.floor(negations / 3);
  const remainder = negations % 3;
  const neg = [0, 1, 2].map((i) => base + (i < remainder ? 1 : 0));
  return [
    ['positive', 2, 0, Math.floor((positives + 1) / 2)],
    ['positive', 3, 0, Math.floor(positives / 2)],
    ['negation', 2, 1, neg[0]],
    ['negation', 3, 1, neg[1]],
    ['negation', 3, 2, neg[2]],
  ].filter((row) => row[3] > 0);
}

function* combinations(n, k, start = 0, acc = []) {
  if (acc.length === k) { yield [...acc]; return; }
  for (let i = start; i < n; i += 1) yield* combinations(n, k, i + 1, [...acc, i]);
}
const structurePatterns = (actions, negs) => [...combinations(actions, negs)].map((pos) => Array.from({ length: actions }, (_, i) => (pos.includes(i) ? 'N' : 'P')).join('-'));

export const DEFAULT_BALANCE = Object.freeze({ negPositionMaxDiff: 1, balanceMaxDiff: 2, assemblyMaxAttempts: 3000 }); // legacy config.py values

const spread = (values) => Math.max(...values) - Math.min(...values);

/** How many negated instructions stand at position 1 / 2 / 3, summed over a block's structures ("N-P-N" ...). */
function negPositionCounts(structures) {
  const counts = [0, 0, 0];
  for (const s of structures) s.split('-').forEach((mark, position) => { if (mark === 'N') counts[position] += 1; });
  return counts;
}

function planStructures(rng, composition, blocksCount, balance) {
  const blocks = [];
  for (let b = 0; b < blocksCount; b += 1) {
    const structures = [];
    for (const [, actions, negs, count] of composition) {
      const patterns = structurePatterns(actions, negs);
      for (let i = 0; i < count; i += 1) structures.push(rng.choice(patterns));
    }
    blocks.push(structures);
  }
  const perBlock = blocks.map(negPositionCounts);
  for (let position = 0; position < 3; position += 1) {
    if (spread(perBlock.map((c) => c[position])) > balance.negPositionMaxDiff) return null;
  }
  return blocks;
}

/** Shuffle up to 200 times until no two neighbouring items (also across the block border) have the same structure. */
function orderBlock(rng, structures, previous) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const order = [...structures];
    rng.shuffle(order);
    const chain = previous ? [previous, ...order] : order;
    if (chain.every((a, i) => i === chain.length - 1 || a !== chain[i + 1])) return order;
  }
  return null;
}

function balanceOk(blocks, balance) {
  const keyDiff = blocks.map((items) => items.flatMap((it) => it.instructions).reduce((n, ins) => n + (ins.key === 'F' ? 1 : ins.key === 'J' ? -1 : 0), 0));
  if (spread(keyDiff) > balance.balanceMaxDiff) return false;
  for (const count of REPEAT_COUNTS) {
    const values = blocks.map((items) => items.flatMap((it) => it.instructions).filter((ins) => ins.count === count).length);
    if (spread(values) > balance.balanceMaxDiff) return false;
  }
  return true;
}

/**
 * Port of legacy assemble_session (same seeded random stream, same retry loops).
 * Practice items first (kept out of the main pool), then `blocks` x `itemsPerBlock` items drawn from `poolDsls` (items that have audio, in pool order).
 * Retry rules: (1) negation positions 1/2/3 may differ by at most negPositionMaxDiff between blocks, (2) no two neighbouring
 * items share a structure (also from the last practice item into block 1 and across blocks), (3) across blocks the F-minus-J count
 * and the number of instructions with repeat count 1 / 2 / 3 differ by at most balanceMaxDiff. An item is used once per session.
 * Throws RangeError when the pool lacks items of a needed structure or no valid plan is found in assemblyMaxAttempts tries.
 * Returns { practice: [item...], blocks: [[item...]] }.
 */
export function assembleSession(seed, poolDsls, itemsPerBlock, blocks, practiceDsls = DEFAULT_PRACTICE_DSLS, balance = DEFAULT_BALANCE) {
  const items = poolDsls.map((d) => parseDsl(d));
  const practice = practiceDsls.map(parseDsl);
  const skip = new Set(practice.map((p) => p.dsl));
  const byStructure = new Map();
  for (const item of items) {
    if (skip.has(item.dsl) || !isValidItem(item)) continue;
    if (!byStructure.has(item.structure)) byStructure.set(item.structure, []);
    byStructure.get(item.structure).push(item);
  }
  const rng = new PyRandom(seed);
  const composition = blockComposition(itemsPerBlock);
  const lastPractice = practice.length ? practice[practice.length - 1].structure : null;

  for (let attempt = 0; attempt < balance.assemblyMaxAttempts; attempt += 1) {
    const plan = planStructures(rng, composition, blocks, balance);
    if (plan === null) continue;
    const needed = new Map();
    for (const block of plan) for (const s of block) needed.set(s, (needed.get(s) ?? 0) + 1);
    for (const [s, n] of needed) {
      if ((byStructure.get(s) ?? []).length < n) throw new RangeError('pool does not contain enough items for the required block structures');
    }
    const ordered = [];
    let previous = lastPractice;
    for (const block of plan) {
      const order = orderBlock(rng, block, previous);
      if (order === null) break;
      ordered.push(order);
      previous = order[order.length - 1];
    }
    if (ordered.length !== blocks) continue;
    for (let inner = 0; inner < 50; inner += 1) {
      const used = new Set();
      const chosenBlocks = [];
      for (const order of ordered) {
        const chosen = [];
        for (const structure of order) {
          const candidates = byStructure.get(structure).filter((it) => !used.has(it.dsl));
          const item = rng.choice(candidates);
          used.add(item.dsl);
          chosen.push(item);
        }
        chosenBlocks.push(chosen);
      }
      if (balanceOk(chosenBlocks, balance)) return { practice, blocks: chosenBlocks };
    }
  }
  throw new RangeError('could not assemble a session that satisfies the constraints');
}
