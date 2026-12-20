// Story-question activities (기억하고 답변하기, 소음 속 듣기): one typed / spoken answer -> scoring_v3 judgment units. ONE small module.
// The answer is matched by the ported legacy scorers (src/core/scoring/recallAnswer.js, listeningInNoise.js; tested against Python), so the
// matching rules (normalization of spaces / case / trailing marks, "3다시2" -> "3-2", accepted answers, contains-match, spelling distance) are
// exactly the legacy ones. This module only turns their result into tags.
// PROVISIONAL mapping (step 7; NOT final). One unit per answer unit of the question (a question needs 1 or 2 answer units):
//   unit answered right ........................................ COR
//   unit not answered right .................................... WRG   attrs.errorType = pending_synonym | pre_change | cross_info | mentioned_other |
//                                                                          listening_confusion_candidate | input_error_candidate | spelling_similar_unclassified | not_mentioned
//   input_error_candidate additionally gets the auxiliary tag INP (a probable typing error)
//   no answer at all (time ran out, or "모르겠어요") ............. every unit OMI + NRS (attrs.status 'timeout' | 'dont_know')
//   the engine failed and nothing was heard .................... units are marked invalid
// attrs also carry questionType, answerCategory, hasChange (the question asks about information that changed in the passage), status, needsReview.
import { latenciesOf } from '../answerCapture.js';
import { scoreAnswer } from '../../core/scoring/listeningInNoise.js';
import { scoreResponse } from '../../core/scoring/recallAnswer.js';

const FATAL_ENGINE_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'network']);

/** score(question, story, text, {autoSubmitted}) -> { status, error_type, matched_units, wrong_unit_types, response_units, needs_review } */
const SCORERS = {
  recall_answer: (q, s, text, o) => scoreResponse(q, s, text, o),
  listening_in_noise: (q, s, text, o) => scoreAnswer(q, s, text, o),
};

/**
 * @param {string} activityId  'recall_answer' | 'listening_in_noise'
 * @param {object} p  { question, story, scoredText, autoSubmitted, trialId, inputMode, rtMs, speechOnsetApproxMs, rawText, engineError }
 */
export function tagAnswer(activityId, p) {
  const { question, story } = p;
  const res = SCORERS[activityId](question, story, p.scoredText, { autoSubmitted: Boolean(p.autoSubmitted) });
  const noAnswer = res.status === 'timeout' || res.status === 'dont_know';
  const invalid = String(p.rawText ?? p.scoredText).trim() === '' && FATAL_ENGINE_ERRORS.has(p.engineError ?? '');
  const matched = new Set(res.matched_units);
  let wrongAt = 0;
  return question.units.map((u) => {
    const attrs = {
      trialId: p.trialId, questionId: question.question_id, storyId: story.story_id, unitId: u.unit_id, inputMode: p.inputMode ?? null,
      questionType: question.question_type, answerCategory: question.answer_category, hasChange: Boolean(question.difficulty_metadata?.has_change),
      status: res.status, needsReview: Boolean(res.needs_review), speechOnsetApproxMs: p.speechOnsetApproxMs ?? null,
    };
    let tags;
    if (matched.has(u.unit_id)) tags = ['COR'];
    else if (noAnswer) tags = ['OMI', 'NRS'];
    else {
      const errorType = (res.wrong_unit_types ?? [])[wrongAt] ?? res.error_type ?? 'not_mentioned'; // the noise scorer gives only the overall error_type (legacy scoring.score_answer)
      wrongAt += 1;
      attrs.errorType = errorType;
      tags = ['WRG'];
      if (errorType === 'input_error_candidate') tags.push('INP');
    }
    const unit = { id: `${p.trialId}:${u.unit_id}`, tags, measures: { rt_ms: p.rtMs ?? null }, attrs };
    return invalid ? { ...unit, invalid: true } : unit;
  });
}

/** Re-make the units of one saved answer: raw 'answer' entry + the question / story snapshot saved with it. */
export const rescoreAnswer = (activityId, snapshot, answer) => tagAnswer(activityId, {
  question: snapshot.question, story: snapshot.story, scoredText: answer.scoredText, rawText: answer.text, autoSubmitted: answer.autoSubmitted, trialId: answer.trialId,
  inputMode: answer.inputMode, ...latenciesOf(answer), engineError: answer.error?.code ?? null,
});

/** The scoring result itself (status, matched units, error type): shown by the check-mode panel and the counselor screen. DERIVED, never the source of truth. */
export const matchResult = (activityId, snapshot, answer) => SCORERS[activityId](snapshot.question, snapshot.story, answer.scoredText, { autoSubmitted: Boolean(answer.autoSubmitted) });
