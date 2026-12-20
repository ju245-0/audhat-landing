// DEMO ONLY. Everything here is switched on by the demo build (vite --mode demo sets import.meta.env.VITE_AUDHAT_DEMO = '1'). In a normal build the flag is the
// literal '' so `demoNow` / `demoSchedule` return null and the rest is dead code.
import plan from '../config/demoPlan.json';

export const DEMO = import.meta.env.VITE_AUDHAT_DEMO === '1';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The demo day schedule (rows for allocateDay, mode 'fixed'); slot C is plan.slotC ([TBD]). */
export function buildDemoSchedule(p = plan) {
  const ids = { ...p.slots, C: p.slotC };
  return p.days.map((d) => {
    const activities = d.slots.map((s) => ids[s]);
    const bundles = bundlesOfDay(d.day, activities, p);
    return { fromDay: d.day, toDay: d.day, mode: 'fixed', activities, totalMinutes: d.totalMinutes, ...(bundles ? { bundles } : {}) };
  });
}
/** DEMO: the bundle slot letter of an activity in the plan (ㄱ listening_in_noise, ㄴ instruction_key, ㄷ song_word); bundle name = "day<N>_<letter>". */
const SLOT_LETTER = { listening_in_noise: 'ㄱ', instruction_key: 'ㄴ', song_word: 'ㄷ' };
const PER_BLOCK_ACTIVITIES = ['listening_in_noise', 'recall_answer', 'voice_reaction', 'dictation'];

/** DEMO: the bundle of each activity of the day that has one ({ activityId: bundle name }), or null. */
export function bundlesOfDay(day, activities, p = plan) {
  const out = {};
  for (const id of activities) {
    const name = SLOT_LETTER[id] ? `day${day}_${SLOT_LETTER[id]}` : null;
    if (name && demoBundleBlocks(id, name, p, true)) out[id] = name;
  }
  return Object.keys(out).length ? out : null;
}
/**
 * The blocks of a bundle: instruction_key = blocks of DSL strings, song_word = blocks of song ids, the story / voice / dictation
 * activities = their id list cut into blocks of plan.activityBlocks[id].perBlock. null when there is none (also outside the demo build).
 */
export function demoBundleBlocks(activityId, name, p = plan, force = false) {
  if ((!DEMO && !force) || !name) return null;
  if (activityId === 'instruction_key') return p.instructionKeyBundles?.bundles?.[name] ?? null;
  if (activityId === 'song_word') return p.songBundles?.bundles?.[name] ?? null;
  if (!PER_BLOCK_ACTIVITIES.includes(activityId)) return null;
  const ids = p.storyBundles?.[activityId]?.[name];
  const per = p.activityBlocks?.[activityId]?.perBlock;
  if (!ids?.length || !per || ids.length % per !== 0) return null;
  return Array.from({ length: ids.length / per }, (_, i) => ids.slice(i * per, (i + 1) * per));
}
/** DEMO: recall_answer / voice_reaction / dictation are not in the 7-day plan; they play an "extra_*" bundle: the one named in the address (?demoBundle=extra_recall_2), else the first. */
export function demoExtraBlocks(activityId, { search = globalThis.location?.search ?? '', p = plan, force = false } = {}) {
  if (!DEMO && !force) return null;
  const names = Object.keys(p.storyBundles?.[activityId] ?? {}).filter((n) => n.startsWith('extra_'));
  const want = new URLSearchParams(search).get('demoBundle');
  const name = names.includes(want) ? want : names[0];
  return name ? demoBundleBlocks(activityId, name, p, true) : null;
}
export const demoSchedule = () => (DEMO ? buildDemoSchedule() : null);

/** A clock whose "today" is the date in the address (?demoDate=YYYY-MM-DD), keeping the real time of day. No such date = the real clock. Memory only (nothing stored). */
export function createDemoNow({ search = globalThis.location?.search ?? '', real = () => new Date() } = {}) {
  const want = new URLSearchParams(search).get('demoDate');
  if (!DATE_RE.test(want ?? '') || Number.isNaN(Date.parse(`${want}T00:00:00`))) return real;
  const [y, m, d] = want.split('-').map(Number);
  return () => { const t = real(); return new Date(y, m - 1, d, t.getHours(), t.getMinutes(), t.getSeconds(), t.getMilliseconds()); };
}
export const demoNow = () => (DEMO ? createDemoNow() : null);
