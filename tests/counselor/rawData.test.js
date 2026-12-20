// 상세 > 결과 > raw data table builder (SYNTHETIC records). Pure; no score is computed.
import { describe, expect, it } from 'vitest';
import { countsText, rawDataRows, resultText, tagCounts } from '../../src/counselor/frame/rawData.js';
import recallBank from '../../src/stimuli/legacy/recall_answer.bank.json';

const rec = (activityId, data) => ({ id: 'r', activityId, kind: 'session', mode: 'regular', data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, ...data } });
const at = (trialId, role, index, onsetPerfMs) => ({ trialId, role, index, clipId: null, onsetPerfMs, scheduledMs: onsetPerfMs });
const story = recallBank.regular.stories.find((s) => s.story_id === 'S03'); const question = recallBank.regular.questions.find((q) => q.question_id === 'S03Q1');
const snap = { question: { question_id: question.question_id, story_id: 'S03', question_type: question.question_type, question_text: question.question_text, units: question.units, difficulty_metadata: {} },
  story: { story_id: 'S03', text: story.text, info_units: story.info_units, difficulty_metadata: {} } };
const recall = (text) => rec('recall_answer', { settings: { answerWindowS: 10 },
  raw: [{ type: 'problem', trialId: 'b1s1q1', storyId: 'S03', questionId: 'S03Q1', snapshot: snap }, { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', text, scoredText: text, stimulusEndMs: 30000, openedMs: 30050, submitBy: 'enter', submitMs: 33000, autoSubmitted: false, timing: { firstKeydownMs: 31000, inputEvents: [{ timeStamp: 31000 }], endedMs: 33000 }, error: null }],
  presented: [at('b1s1:story', 'story_beep', 0, 10000), at('b1s1:story', 'story', 1, 10300), at('b1s1q1', 'question_beep', 0, 28000), at('b1s1q1', 'question', 1, 28300)] });
const sentence = { text: '아이가 공을 찼다', words: [{ word_id: 'w1', surface_form: '아이가', pos_role: 'subject' }, { word_id: 'w2', surface_form: '공을', pos_role: 'object' }, { word_id: 'w3', surface_form: '찼다', pos_role: 'verb' }] };
const dict = (text) => rec('dictation', { raw: [{ type: 'problem', trialId: 'd1', sentence }, { type: 'answer', trialId: 'd1', inputMode: 'keyboard', text }] });
const song = rec('song_word', { settings: { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } },
  raw: [{ type: 'song', trialId: 's1', packId: 'p1', targetWord: '봄', targetOnsetsMs: [1000, 5000] }, { type: 'press', trialId: 's1', key: 'space', timeStamp: 11300 }],
  presented: [{ trialId: 's1', role: 'song', index: 0, onsetPerfMs: 10000 }] });

describe('rawDataRows', () => {
  it('story activities: one row per question with the user answer, the correct answer, the scorer tags and the RT; grouped by story', () => {
    const d = rawDataRows(recall('태오')); expect(d.available).toBe(true);
    expect(d.rows[0]).toMatchObject({ group: 'S03', input: '태오', expected: '태오', tags: ['COR'], rtMs: 1000 });
    expect(d.groups).toHaveLength(1); expect(d.counts).toEqual([{ tag: 'COR', label: expect.any(String), count: 1 }]);
    expect(rawDataRows(recall('민수')).rows[0].tags).not.toContain('COR');
  });
  it('dictation: one row per sentence, input = what was typed, expected = the sentence, tags from the scorer', () => {
    const r = rawDataRows(dict('아이가 찼다')).rows[0];
    expect(r).toMatchObject({ trialId: 'd1', input: '아이가 찼다', expected: '아이가 공을 찼다' }); expect(r.tags).toContain('OMI');
  });
  it('song_word: one row per target word; a press that scored = 누름 with its RT, no press = 누르지 않음; counts per tag', () => {
    const d = rawDataRows(song);
    expect(d.rows.map((x) => x.input)).toEqual(['스페이스 누름', '누르지 않음']); expect(d.rows[0].rtMs).toBe(300); expect(d.rows[1].tags).toContain('OMI');
    expect(countsText(d.rows)).toMatch(/1/);
  });
  it('practice rows are not listed; a record without raw data or an unknown activity is unavailable (never invented)', () => {
    const flags = rec('cheongbaek_flags', { settings: {}, raw: [{ type: 'block', trialId: 'practice1', practice: true, intervalMs: 4000, windowLensMs: [4000], leadInMs: 1000, items: [{ itemId: 'x', kind: 'k', text: 't', expected: ['bu'], forbidden: [], parts: [['bu', false]] }] }], presented: [at('practice1', 'instruction', 0, 5000)] });
    expect(rawDataRows(flags).rows).toEqual([]);
    for (const a of ['song_word', 'voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'recall_answer', 'listening_in_noise', 'dictation', 'nope']) expect(rawDataRows(rec(a, {})).available).toBe(false);
    expect(rawDataRows(null).available).toBe(false);
  });
  it('tagCounts counts a tag once per row; resultText names the tags', () => {
    expect(tagCounts([{ tags: ['COR', 'COR'] }, { tags: ['OMI'] }, { tags: ['COR'] }]).map((x) => [x.tag, x.count])).toEqual([['COR', 2], ['OMI', 1]]);
    expect(resultText([])).toBe('-'); expect(resultText(['COR'])).toContain('(COR)');
  });
});
