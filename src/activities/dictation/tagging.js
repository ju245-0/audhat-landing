// Dictation (받아 말하기): the transcript / typed text of one sentence -> scoring_v3 judgment units. ONE small module, easy to change.
// PROVISIONAL mapping (step 7; NOT final). One unit per ORIGINAL word, plus one unit per inserted word (the opportunity is the word slot):
//   word said right ........................................ COR
//   word said as a phonetically similar word, or with the same standard pronunciation ... COR   (attrs.matchKind; the legacy score counts both as right)
//   word left out .......................................... OMI
//   word replaced by an unrelated word ..................... WRG   (attrs.subType 'unrelated', attrs.responseForm)
//   word said in a different place (adjacent or far) ........ ORD   (attrs.transpositionType)
//   a word that is not in the sentence ..................... COM   (one extra unit; attrs.responseForm)
//   nothing said / typed (empty text) ...................... every word OMI + NRS (no response)
//   the engine failed (no permission, no language pack, ...) and nothing was heard ... units are marked invalid (left out of every calculation)
// Thresholds are in a settings object copied from the legacy code (src/stimuli/legacy/dictation.settings.json); the classifier is a port
// of legacy error_classification.py (src/activities/dictation/classify.js, tested against the Python code).
import { latenciesOf } from '../answerCapture.js';
import { classifyTrialErrors } from './classify.js';

const FATAL_ENGINE_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'network']);

/**
 * @param {object} sentence  { sentence_id, words:[{word_id,surface_form,pos_role}], difficulty_level }
 * @param {string} text      what was recognized / typed
 * @param {object} meta      { trialId, inputMode, rtMs?, speechOnsetApproxMs?, engineError? }
 */
export function tagSentence(sentence, text, meta = {}) {
  const trialId = meta.trialId ?? 't';
  const errors = classifyTrialErrors(sentence, text);
  const noResponse = String(text).trim() === '';
  const invalid = noResponse && FATAL_ENGINE_ERRORS.has(meta.engineError ?? '');
  const common = { trialId, sentenceId: sentence.sentence_id, inputMode: meta.inputMode ?? null, difficulty: sentence.difficulty_level ?? null };
  const measures = { rt_ms: meta.rtMs ?? null };
  const wrap = (unit) => (invalid ? { ...unit, invalid: true } : unit);
  const units = sentence.words.map((w, i) => {
    const e = errors.find((x) => x.word_id === w.word_id && x.error_type !== 'insertion');
    const tags = [];
    const attrs = { ...common, wordId: w.word_id, wordIndex: i, surfaceForm: w.surface_form, posRole: w.pos_role ?? null, speechOnsetApproxMs: meta.speechOnsetApproxMs ?? null };
    if (!e) tags.push('COR');
    else if (e.error_type === 'omission') { tags.push('OMI'); if (noResponse) tags.push('NRS'); } else if (e.error_type === 'transposition') { tags.push('ORD'); attrs.transpositionType = e.transposition_type; attrs.pairedWordId = e.paired_word_id; } else if (e.sub_type === 'unrelated') { tags.push('WRG'); attrs.subType = e.sub_type; attrs.responseForm = e.response_form; } else { tags.push('COR'); attrs.matchKind = e.sub_type; attrs.responseForm = e.response_form; }
    if (e) { attrs.positionBucket = e.word_position_ratio; attrs.lowConfidence = e.low_confidence; }
    return wrap({ id: `${trialId}:w${i}`, tags, measures, attrs });
  });
  errors.filter((e) => e.error_type === 'insertion').forEach((e, k) => {
    units.push(wrap({
      id: `${trialId}:x${k}`, tags: ['COM'], measures: { rt_ms: null },
      attrs: { ...common, responseForm: e.response_form, positionBucket: e.word_position_ratio, lowConfidence: e.low_confidence, inserted: true },
    }));
  });
  return units;
}

/** Re-make the units of one saved trial (raw answer + raw problem). */
export const rescoreTrial = (problem, answer) => tagSentence(problem.sentence, answer.text, {
  trialId: answer.trialId, inputMode: answer.inputMode, ...latenciesOf(answer), engineError: answer.error?.code ?? null,
});
