// Question draw for the story-question activities (기억하고 답변하기, 소음 속 듣기). Port of legacy draw_questions
// (legacy_python/activities/recall_answer/question_bank.py): a story with a question POOL gets QUESTIONS_PER_STORY questions drawn from its
// pool; when the story has a "changed information" question, one of those is always asked (so a pre-change answer can be observed).
// Same random calls as Python's random.Random: choice(changed), then sample(rest, k - 1) (the pool method of random.sample).
import { PyRandom } from '../../stimuli/pyRandom.js';

export const QUESTIONS_PER_STORY = 2;

/** Python random.sample for a small population (n <= setsize, the pool method). */
export function pySample(rng, population, k) {
  const n = population.length;
  if (k < 0 || k > n) throw new RangeError('sample larger than population');
  let setsize = 21;
  if (k > 5) setsize += 4 ** Math.ceil(Math.log(k * 3) / Math.log(4));
  if (n > setsize) throw new RangeError('population too large for this port of random.sample');
  const pool = [...population];
  const result = [];
  for (let i = 0; i < k; i += 1) {
    const j = rng.randbelow(n - i);
    result.push(pool[j]);
    pool[j] = pool[n - i - 1];
  }
  return result;
}

/** bank = { stories, questions }. Returns { stories, questions } where every story has at most `perStory` questions, order_in_block renumbered 1..n. */
export function drawQuestions(bank, rng, perStory = QUESTIONS_PER_STORY) {
  const byStory = (id) => bank.questions.filter((q) => q.story_id === id);
  if (bank.stories.every((s) => byStory(s.story_id).length <= perStory)) return bank;
  const chosen = [];
  for (const story of bank.stories) {
    const pool = [...byStory(story.story_id)].sort((a, b) => a.order_in_block - b.order_in_block);
    const changed = pool.filter((q) => q.difficulty_metadata?.has_change);
    let picked;
    if (changed.length > 0) {
      const first = rng.choice(changed);
      const rest = pool.filter((q) => q !== first);
      picked = [first, ...pySample(rng, rest, Math.min(perStory - 1, rest.length))].sort((a, b) => a.order_in_block - b.order_in_block);
    } else {
      picked = pySample(rng, pool, Math.min(perStory, pool.length)).sort((a, b) => a.order_in_block - b.order_in_block);
    }
    picked.forEach((q, i) => chosen.push({ ...q, order_in_block: i + 1 }));
  }
  return { stories: bank.stories, questions: chosen };
}

export const drawForSeed = (bank, seed, perStory) => drawQuestions(bank, new PyRandom(seed), perStory);
