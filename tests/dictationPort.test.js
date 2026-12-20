// The JS port of the dictation word alignment / error classification / scores / session order, and of the question draw, give the same
// results as the legacy Python code (fixture made by tools/py/make_dictation_baseline.py). The pos_role of an INSERTED word is not compared:
// the browser has no morphological analyzer (the port gives null; see classify.js).
import { describe, expect, it } from 'vitest';
import baseline from './fixtures/python_dictation_baseline.json';
import bank from '../src/stimuli/legacy/dictation.sentences.json';
import recall from '../src/stimuli/legacy/recall_answer.bank.json';
import lin from '../src/stimuli/legacy/listening_in_noise.bank.json';
import { alignWords } from '../src/activities/dictation/alignment.js';
import { categorizeWordPosition, classifyTrialErrors, orderAccuracyScore, sentenceMeaningScore, tokenizeResponse } from '../src/activities/dictation/classify.js';
import { isPhoneticallySimilar, toStandardPronunciation } from '../src/activities/dictation/phonetic.js';
import { orderForSeed } from '../src/activities/dictation/order.js';
import { drawForSeed } from '../src/activities/qa/questionDraw.js';

const all = new Map([...bank.regular, ...bank.demo].map((s) => [s.sentence_id, s]));
const opKeys = (o) => ({ op_type: o.opType, orig_index: o.origIndex, resp_index: o.respIndex, paired_orig_index: o.pairedOrigIndex, transposition_kind: o.transpositionKind });

describe('dictation port == legacy Python', () => {
  it(`alignment, errors and scores for ${baseline.cases.length} answers`, () => {
    const seen = new Set();
    for (const c of baseline.cases) {
      const s = all.get(c.sentence_id);
      const original = s.words.map((w) => w.surface_form);
      expect(tokenizeResponse(c.answer), JSON.stringify(c.answer)).toEqual(c.tokens);
      expect(alignWords(original, c.tokens).map(opKeys), `${c.sentence_id} ${c.answer}`).toEqual(c.ops);
      const errors = classifyTrialErrors(s, c.answer).map((e) => (e.error_type === 'insertion' ? { ...e, pos_role: null } : e));
      const expected = c.errors.map(({ word_position_time_ratio, ...rest }) => ({ ...rest, word_position_time_ratio }));
      expect(errors, `${c.sentence_id} ${c.answer}`).toEqual(expected);
      expect(sentenceMeaningScore(original.length, errors)).toBeCloseTo(c.meaning, 12);
      expect(orderAccuracyScore(original.length, errors)).toBeCloseTo(c.order, 12);
      errors.forEach((e) => seen.add(e.error_type === 'substitution' ? `sub:${e.sub_type}` : e.error_type));
    }
    // the fixture exercises every kind of error
    for (const k of ['omission', 'insertion', 'transposition', 'sub:phonetic_similar', 'sub:unrelated']) expect(seen.has(k), k).toBe(true);
    expect(baseline.cases.some((c) => c.ops.some((o) => o.transposition_kind === 'non_adjacent'))).toBe(true);
  });

  it('phonetic similarity and standard pronunciation', () => {
    for (const p of baseline.phonetics) {
      expect(isPhoneticallySimilar(p.a, p.b), `${p.a}/${p.b}`).toBe(p.similar);
      expect(toStandardPronunciation(p.a)).toBe(p.std_a);
      expect(toStandardPronunciation(p.b)).toBe(p.std_b);
    }
    expect(toStandardPronunciation('일은')).toBe('이른');
  });

  it('word position buckets', () => {
    expect([0, 1, 2].map((i) => categorizeWordPosition(i, 3))).toEqual(['early', 'middle', 'late']);
    expect(categorizeWordPosition(0, 0)).toBe('middle');
  });

  it('the balanced session order is the same for the same seed', () => {
    for (const o of baseline.orders) {
      const pool = o.set === 'regular' ? bank.regular : bank.demo;
      expect(orderForSeed(pool, o.seed).map((s) => s.sentence_id), `${o.set} ${o.seed}`).toEqual(o.ids);
    }
  });

  it('the question draw (changed-information question always asked) is the same for the same seed', () => {
    for (const d of baseline.recall_draws) expect(drawForSeed(recall.demo, d.seed).questions.map((q) => [q.question_id, q.order_in_block]), `recall ${d.seed}`).toEqual(d.questions);
    for (const d of baseline.lin_draws) expect(drawForSeed(lin, d.seed).questions.map((q) => [q.question_id, q.order_in_block]), `lin ${d.seed}`).toEqual(d.questions);
  });
});
