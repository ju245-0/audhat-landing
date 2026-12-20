// The guardian payload builder (SYNTHETIC records): final scores and four outcome classes only; no tag code, weight, link or setting field anywhere in the JSON.
import { describe, expect, it } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { buildGuardianResults } from '../../src/guardian/results.js';
import { TAG_DICTIONARY, tagsOf } from '../../src/designer/dictionary.js';
import recallBank from '../../src/stimuli/legacy/recall_answer.bank.json';

const at = (trialId, role, index, onsetPerfMs) => ({ trialId, role, index, clipId: null, onsetPerfMs, scheduledMs: onsetPerfMs });
const story = recallBank.regular.stories.find((s) => s.story_id === 'S03'); const question = recallBank.regular.questions.find((q) => q.question_id === 'S03Q1');
const snap = { question: { question_id: question.question_id, story_id: 'S03', question_type: question.question_type, question_text: question.question_text, units: question.units, difficulty_metadata: {} }, story: { story_id: 'S03', text: story.text, info_units: story.info_units, difficulty_metadata: {} } };
const session = (id, activityId, data, over = {}) => ({ id, userId: 'C-0001', activityId, sessionId: id, kind: 'session', recordedAt: '2026-12-01T01:00:00.000Z', mode: 'regular', partial: false, data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, flow: { dailySessionId: 'F1', order: 1 }, ...data }, ...over });
const recall = (text) => session('r1', 'recall_answer', { settings: { answerWindowS: 10 },
  raw: [{ type: 'problem', trialId: 'b1s1q1', storyId: 'S03', questionId: 'S03Q1', snapshot: snap }, { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', text, scoredText: text, stimulusEndMs: 30000, openedMs: 30050, submitBy: 'enter', submitMs: 33000, autoSubmitted: false, timing: { firstKeydownMs: 31000, inputEvents: [{ timeStamp: 31000 }], endedMs: 33000 }, error: null }],
  presented: [at('b1s1:story', 'story_beep', 0, 10000), at('b1s1:story', 'story', 1, 10300), at('b1s1q1', 'question_beep', 0, 28000), at('b1s1q1', 'question', 1, 28300)] });
const sentence = { text: '아이가 공을 찼다', words: [{ word_id: 'w1', surface_form: '아이가', pos_role: 'subject' }, { word_id: 'w2', surface_form: '공을', pos_role: 'object' }, { word_id: 'w3', surface_form: '찼다', pos_role: 'verb' }] };
const dict = (text) => session('d1', 'dictation', { raw: [{ type: 'problem', trialId: 'd1', sentence }, { type: 'answer', trialId: 'd1', inputMode: 'keyboard', text }] }, { recordedAt: '2026-12-01T01:10:00.000Z' });
const flow = { id: 'F1', userId: 'C-0001', activityId: 'daily_flow', sessionId: 'F1', kind: 'flow', mode: 'regular', recordedAt: '2026-12-01T01:00:00.000Z', data: { status: 'completed', startedAt: '2026-12-01T01:00:00.000Z', plan: [{ order: 1, activityId: 'recall_answer', status: 'completed', participation: 4, sessionId: 'r1' }, { order: 2, activityId: 'dictation', status: 'completed', participation: 5, sessionId: 'd1' }], dailyEvaluation: { text: '재미있었어요' } } };
const TAGS = [...new Set(Object.keys(TAG_DICTIONARY).flatMap(tagsOf))];

describe('buildGuardianResults', () => {
  const out = buildGuardianResults([flow, recall('태오'), dict('아이가 찼다')], preset);
  it('one day with its activities in order, outcomes in four plain classes with the input and the expected answer', () => {
    expect(out.days).toHaveLength(1); const d = out.days[0];
    expect(d).toMatchObject({ day: '2026-12-01', state: 'done', evaluationText: '재미있었어요' });
    expect(d.activities.map((a) => a.activityId)).toEqual(['recall_answer', 'dictation']);
    expect(d.activities[0].trials[0]).toMatchObject({ input: '태오', expected: '태오', outcome: 'right' });
    expect(d.activities[1].trials[0]).toMatchObject({ input: '아이가 찼다', expected: '아이가 공을 찼다', outcome: 'wrong' });
    expect(d.plan.map((p) => p.participation)).toEqual([4, 5]);
  });
  it('a wrong answer is 틀림, no input at all is 없음; counts add up', () => {
    expect(buildGuardianResults([flow, recall('민수')], preset).days[0].activities[0].trials[0].outcome).toBe('wrong');
    const none = buildGuardianResults([dict('')], preset).days[0].activities[0]; expect(none.trials[0].outcome).toBe('none'); expect(none.counts).toMatchObject({ none: 1, right: 0 });
  });
  it('scores are numbers or null (never 0 for a missing one) and element scores are keyed by element id only', () => {
    const d = out.days[0];
    for (const v of Object.values(d.scores)) expect(v === null || Number.isFinite(v)).toBe(true);
    expect(Object.keys(d.elements)).toHaveLength(5);
    expect(buildGuardianResults([flow, recall('태오')], {}).days[0].scores.recall_answer).toBeNull();
  });
  it('the JSON has no tag code, no tags / weights / links / settings key; an empty client gives no days', () => {
    const text = JSON.stringify(out);
    for (const t of TAGS) expect(text, t).not.toContain(`"${t}"`);
    expect(text).not.toMatch(/"(tags|weights?|links?|settings|activityScoreWeights|activityElementLinks|tagThresholds)"/);
    expect(buildGuardianResults([], preset).days).toEqual([]);
  });
});
