// Port of legacy_python/activities/dictation/error_classification.py + the sentence-meaning / order scores of scoring.py (rules unchanged).
// Differences from the legacy code (ASSUMPTIONS):
//   - no morphological analyzer in the browser: the pos_role of an INSERTED word (a word that is not in the sentence) is null, not an estimate;
//     the pos_role of every original word comes from the sentence bank.
//   - the semantic-similarity judge is always the null judge of the legacy code: a substitution that is neither phonetically similar nor
//     pronunciation-equal is "unrelated" with grade null (waiting for the counselor).
import { alignWords } from './alignment.js';
import { isPhoneticallySimilar, toStandardPronunciation } from './phonetic.js';

export const LOW_CONFIDENCE_THRESHOLD = 0.6;

/** Whitespace words; a trailing . ? ! is cut off (the bank words are written without it). Same as the legacy tokenize_response. */
export const tokenizeResponse = (sttText) => sttText.split(/\s+/).filter((t) => t !== '').map((t) => t.replace(/[.?!]+$/, ''));

export function categorizeWordPosition(index, total) {
  if (total <= 0) return 'middle';
  if (index < total / 3) return 'early';
  if (index >= (2 * total) / 3) return 'late';
  return 'middle';
}

export function classifySubstitution(originalWord, responseWord) {
  if (isPhoneticallySimilar(originalWord, responseWord)) return ['phonetic_similar', null];
  if (isPhoneticallySimilar(toStandardPronunciation(originalWord), toStandardPronunciation(responseWord))) return ['pronunciation_based_correct', null];
  return ['unrelated', null];
}

const confidenceFields = (c) => (c === null || c === undefined ? [null, false] : [c, c < LOW_CONFIDENCE_THRESHOLD]);
const blank = (errorType) => ({
  error_type: errorType, word_id: null, surface_form: null, response_form: null, pos_role: null, sub_type: null, is_semantic_similar: null,
  transposition_type: null, paired_word_id: null, original_position: null, response_position: null, word_position_ratio: null,
  word_position_time_ratio: null, stt_confidence: null, low_confidence: false,
});

/**
 * sentence = { words: [{ word_id, surface_form, pos_role }] }; sttText = the recognized / typed text.
 * wordConfidences (optional): confidence per RESPONSE word. Returns the word-level errors (right words are not listed), legacy field names.
 */
export function classifyTrialErrors(sentence, sttText, wordConfidences = null) {
  const originalWords = sentence.words.map((w) => w.surface_form);
  const responseWords = tokenizeResponse(sttText);
  const total = originalWords.length;
  const conf = (i) => (i === null || !wordConfidences || i >= wordConfidences.length ? null : wordConfidences[i]);
  const errors = [];
  for (const op of alignWords(originalWords, responseWords)) {
    if (op.opType === 'equal') continue;
    if (op.opType === 'omission') {
      const w = sentence.words[op.origIndex];
      errors.push({ ...blank('omission'), word_id: w.word_id, surface_form: w.surface_form, pos_role: w.pos_role, word_position_ratio: categorizeWordPosition(op.origIndex, total) });
    } else if (op.opType === 'insertion') {
      const [c, low] = confidenceFields(conf(op.respIndex));
      errors.push({ ...blank('insertion'), response_form: responseWords[op.respIndex], word_position_ratio: categorizeWordPosition(op.respIndex, responseWords.length), stt_confidence: c, low_confidence: low });
    } else if (op.opType === 'substitution') {
      const w = sentence.words[op.origIndex];
      const rw = responseWords[op.respIndex];
      const [sub, grade] = classifySubstitution(w.surface_form, rw);
      const [c, low] = confidenceFields(conf(op.respIndex));
      errors.push({ ...blank('substitution'), word_id: w.word_id, surface_form: w.surface_form, response_form: rw, pos_role: w.pos_role, sub_type: sub, is_semantic_similar: grade, word_position_ratio: categorizeWordPosition(op.origIndex, total), stt_confidence: c, low_confidence: low });
    } else if (op.opType === 'transposition') {
      const w = sentence.words[op.origIndex];
      const [c, low] = confidenceFields(conf(op.respIndex));
      errors.push({
        ...blank('transposition'), word_id: w.word_id, surface_form: w.surface_form, pos_role: w.pos_role, transposition_type: op.transpositionKind,
        paired_word_id: op.pairedOrigIndex !== null ? sentence.words[op.pairedOrigIndex].word_id : null, original_position: op.origIndex + 1,
        response_position: op.respIndex !== null ? op.respIndex + 1 : null, stt_confidence: c, low_confidence: low,
      });
    }
  }
  return errors;
}

/** Legacy compute_sentence_meaning_score with every weight 1.0 (phonetic / pronunciation-equal substitutions count as right). DERIVED: never stored as source of truth. */
export function sentenceMeaningScore(totalOriginalWords, errors) {
  if (totalOriginalWords <= 0) return 0;
  let consumed = 0;
  let phonetic = 0;
  let pron = 0;
  let semantic = 0;
  for (const e of errors) {
    if (e.error_type === 'insertion') continue;
    consumed += 1;
    if (e.error_type === 'substitution' && e.sub_type === 'phonetic_similar') phonetic += 1;
    else if (e.error_type === 'substitution' && e.sub_type === 'pronunciation_based_correct') pron += 1;
    else if (e.error_type === 'substitution' && e.is_semantic_similar !== null && e.is_semantic_similar !== 0) semantic += e.is_semantic_similar / 3;
  }
  return (totalOriginalWords - consumed + phonetic + pron + semantic) / totalOriginalWords;
}

export function orderAccuracyScore(totalOriginalWords, errors) {
  if (totalOriginalWords <= 0) return 0;
  const transposed = errors.filter((e) => e.error_type === 'transposition').length;
  return Math.max(0, (totalOriginalWords - transposed) / totalOriginalWords);
}
