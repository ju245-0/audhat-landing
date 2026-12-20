// Model of the test / demo settings screen (no DOM): a checkbox per activity, up/down order, blocks (1-20) and items per block (1-60),
// defaults from the time-budget helper, an estimated time per row, and the legacy-style warning when the stimulus pool is smaller
// than the request. The screen (src/ui/settingsScreen.js) only draws this model.
import { defaultVolume } from '../activities/defaultVolume.js';
import { estimateSeconds } from '../activities/timeBudget.js';

export const BLOCK_RANGE = Object.freeze({ min: 1, max: 20 });
export const ITEM_RANGE = Object.freeze({ min: 1, max: 60 });

/** Legacy wording (capacity.py shortfall_message): "<name>: 문제은행에 N개뿐이라 요청한 M문제 중 N문제만 출제됩니다." */
export function shortfallMessage(displayName, requested, capacity) {
  if (capacity === null || capacity === undefined || requested <= capacity) return null;
  return `${displayName}: 문제은행에 ${capacity}개뿐이라 요청한 ${requested}문제 중 ${capacity}문제만 출제됩니다.`;
}

const clampInt = (value, range) => {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return null;
  return Math.min(range.max, Math.max(range.min, n));
};

/**
 * @param {object} options
 * @param {Array<{id, name}>} options.activities   activities offered (ready ones), in default order
 * @param {object} options.budget                  activityTimeBudget.json
 * @param {object} [options.itemStimulusS]         { activityId: seconds } real stimulus time per item when known
 * @param {object} [options.capacities]            { activityId: number|null } how many problems the pool has
 */
export function createSettingsModel({ activities, budget, itemStimulusS = {}, capacities = {}, clipSeconds = {} }) {
  const rows = activities.map((a) => {
    const fit = defaultVolume(budget, a.id, { itemStimulusS: itemStimulusS[a.id], capacity: capacities[a.id] ?? null, clips: clipSeconds[a.id] ?? null });
    return { id: a.id, name: a.name, selected: false, blocks: fit.blocks, itemsPerBlock: fit.itemsPerBlock };
  });
  const find = (id) => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new RangeError(`unknown activity "${id}"`);
    return row;
  };
  const index = (id) => rows.findIndex((r) => r.id === id);

  return {
    get rows() { return rows.map((r) => ({ ...r, ...this.describe(r.id) })); },
    setSelected(id, selected) { find(id).selected = Boolean(selected); },
    moveUp(id) { const i = index(id); if (i > 0) [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; },
    moveDown(id) { const i = index(id); if (i >= 0 && i < rows.length - 1) [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; },
    /** Returns the stored value (clamped to 1-20), or null when the text is not a number (the old value is kept). */
    setBlocks(id, value) { const v = clampInt(value, BLOCK_RANGE); if (v !== null) find(id).blocks = v; return v; },
    setItemsPerBlock(id, value) { const v = clampInt(value, ITEM_RANGE); if (v !== null) find(id).itemsPerBlock = v; return v; },

    /** Estimated seconds and the warning for one row. */
    describe(id) {
      const r = find(id);
      const capacity = capacities[id] ?? null;
      const requested = r.blocks * r.itemsPerBlock;
      return {
        estimatedSeconds: estimateSeconds(budget, id, { blocks: r.blocks, itemsPerBlock: r.itemsPerBlock, itemStimulusS: itemStimulusS[id], clips: clipSeconds[id] ?? null }),
        capacity,
        warning: shortfallMessage(r.name, requested, capacity),
      };
    },
    warnings() { return rows.filter((r) => r.selected).map((r) => this.describe(r.id).warning).filter(Boolean); },
    /** The run plan: selected activities in the shown order. Volume is cut to the pool size when it is smaller (as legacy does). */
    plan() {
      return rows.filter((r) => r.selected).map((r) => {
        const capacity = capacities[r.id] ?? null;
        const requested = r.blocks * r.itemsPerBlock;
        return { activityId: r.id, blocks: r.blocks, itemsPerBlock: r.itemsPerBlock, requestedItems: requested, items: capacity === null ? requested : Math.min(requested, capacity) };
      });
    },
  };
}
