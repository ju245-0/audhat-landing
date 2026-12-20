// Timeline DATA models of the four activities that had none (no drawing yet): pure models over SYNTHETIC raw events (made-up numbers, no real participant).
import { describe, expect, it } from 'vitest';
import { STORY_NOTE, flagsTimeline, shapeTimeline, storyTimeline, timelineModelFor, visualFor } from '../../src/counselor/frame/visuals.js';
import { NO_RAW_NOTICE } from '../../src/counselor/frame/visuals.js';
import { buildItem } from '../../src/activities/cheongbaekFlags/items.js';
import recallBank from '../../src/stimuli/legacy/recall_answer.bank.json';

const rec = (activityId, data) => ({ id: 'r', activityId, kind: 'session', mode: 'regular', data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, ...data } });
const press = (trialId, key, timeStamp) => ({ type: 'press', trialId, key, timeStamp });
const at = (trialId, role, index, onsetPerfMs) => ({ trialId, role, index, clipId: null, onsetPerfMs, scheduledMs: onsetPerfMs });

describe('flagsTimeline (청기백기)', () => {
  const described = (spec, decision = 600) => { const it = buildItem(spec); return { itemId: it.itemId, kind: it.kind, text: it.text, expected: it.expected, forbidden: it.forbidden, parts: it.parts, clipId: null, decisionMs: it.parts.map((_, i) => decision + i * 1000), decisionSource: 'estimate' }; };
  const record = rec('cheongbaek_flags', {
    settings: { chatterMs: 30 },
    raw: [{ type: 'block', trialId: 'b1', practice: false, intervalMs: 4000, windowLensMs: [4000, 4500], leadInMs: 1000, items: [described([['bu', false]]), described([['wd', false]])] },
      press('b1', 'bu', 11500), press('b1', 'wu', 15200)],
    presented: [at('b1', 'instruction', 0, 10000), at('b1', 'instruction', 1, 14000)],
  });
  it('per item: onset, window band, expected keys, the presses and the scorer tags; presses know their instruction', () => {
    const v = flagsTimeline(record); expect(v.available).toBe(true);
    const t = v.trials[0];
    expect(t.leadInMs).toBe(1000); expect(t.intervalMs).toBe(4000); expect(t.practice).toBe(false);
    expect(t.items.map((i) => [i.atMs, i.windowEndMs, i.windowMs])).toEqual([[0, 4000, 4000], [4000, 8500, 4500]]);
    expect(t.items.map((i) => i.expected)).toEqual([['bu'], ['wd']]);
    expect(t.items[0].tags).toEqual(['COR']); expect(t.items[0].rtMs).toBe(900); expect(t.items[0].pressed).toEqual(['bu']);
    expect(t.items[1].tags).not.toContain('COR'); expect(t.items[1].decisionMs).toEqual([600]);
    expect(t.presses.map((p) => [p.atMs, p.key, p.itemIndex])).toEqual([[1500, 'bu', 0], [5200, 'wu', 1]]);
    expect(t.lengthMs).toBeGreaterThan(8500);
  });
  it('missing block, missing settings or missing onsets -> the one-line notice, not an empty chart', () => {
    for (const r of [rec('cheongbaek_flags', {}), rec('cheongbaek_flags', { ...record.data, settings: null }), rec('cheongbaek_flags', { ...record.data, presented: [] })]) {
      const v = flagsTimeline(r); expect(v.available).toBe(false); expect(v.notice).toBe(NO_RAW_NOTICE);
    }
  });
});

describe('shapeTimeline (모양 방향 바꾸기)', () => {
  const trial = (over = {}) => ({ index: 0, rule: 'shape', cueRule: 'shape', cueType: 'cue', position: 1, correct: 't', otherRuleCorrect: 'wu', stimulusWord: '세모 위', practice: false, phase: null, placeholder: false, wordOnsets: { shapeMs: 100, directionMs: 500, source: 'estimate' }, ...over });
  const record = rec('shape_direction_switch', {
    settings: { responseWindowMs: [150, 2000] },
    raw: [{ type: 'block', trialId: 'b1', practice: false, windowLensMs: [5000, 5000], trials: [trial(), trial({ index: 1, rule: 'direction', cueRule: null, cueType: null, position: 2, correct: 'wu', otherRuleCorrect: 't' })] },
      press('b1', 't', 11800), press('b1', 'wd', 16400)],
    presented: [at('b1', 'cue', 0, 10000), at('b1', 'stimulus', 0, 11000), at('b1', 'stimulus', 1, 15000)],
  });
  it('per trial: cue and stimulus onsets, the rule-word time, the window and the answer band, the press and the scorer tags', () => {
    const v = shapeTimeline(record); expect(v.available).toBe(true);
    const [a, b] = v.trials[0].items;
    expect([a.cueAtMs, a.stimAtMs, a.ruleWordAtMs, a.windowStartMs, a.windowEndMs]).toEqual([0, 1000, 1100, 0, 5000]);
    expect([a.responseFromMs, a.responseToMs]).toEqual([1150, 3000]);
    expect(a.rule).toBe('shape'); expect(a.correctKey).toBe('t'); expect(a.pressed).toBe('t'); expect(a.tags).toContain('COR'); expect(a.rtMs).toBe(700); expect(a.rtStimMs).toBe(800);
    expect([b.cueAtMs, b.stimAtMs, b.ruleWordAtMs, b.windowStartMs, b.windowEndMs]).toEqual([null, 5000, 5500, 5000, 10000]);
    expect(b.tags).not.toContain('COR'); expect(b.pressed).toBe('wd');
    expect(v.trials[0].presses.map((p) => [p.atMs, p.key])).toEqual([[1800, 't'], [6400, 'wd']]);
  });
  it('missing raw, missing response window or missing onsets -> the notice', () => {
    for (const r of [rec('shape_direction_switch', {}), rec('shape_direction_switch', { ...record.data, settings: {} }), rec('shape_direction_switch', { ...record.data, presented: [] })]) expect(shapeTimeline(r).available).toBe(false);
  });
});

describe('storyTimeline (기억하고 답변하기 / 소음 속 듣기)', () => {
  const story = recallBank.regular.stories.find((s) => s.story_id === 'S03'); const question = recallBank.regular.questions.find((q) => q.question_id === 'S03Q1');
  const snap = { question: { question_id: question.question_id, story_id: 'S03', question_type: question.question_type, question_text: question.question_text, units: question.units, difficulty_metadata: {} },
    story: { story_id: 'S03', text: story.text, info_units: story.info_units, difficulty_metadata: {} } };
  const base = (activityId, extra = []) => rec(activityId, {
    settings: { answerWindowS: 10 },
    raw: [{ type: 'problem', trialId: 'b1s1q1', storyId: 'S03', questionId: 'S03Q1', snapshot: snap },
      { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', text: '태오', scoredText: '태오', stimulusEndMs: 30000, openedMs: 30050, submitBy: 'enter', submitMs: 33000, autoSubmitted: false,
        timing: { firstKeydownMs: 31000, inputEvents: [{ timeStamp: 31000 }, { timeStamp: 31400 }], endedMs: 33000 }, error: null }, ...extra],
    presented: [at('b1s1:story', 'story_beep', 0, 10000), at('b1s1:story', 'story', 1, 10300), at('b1s1q1', 'question_beep', 0, 28000), at('b1s1q1', 'question', 1, 28300)],
  });
  it('recall_answer: the story is ONE band (onset, no invented duration) with a note; the question, the answer window and the typed answer with its key times', () => {
    const v = storyTimeline('recall_answer', base('recall_answer')); expect(v.available).toBe(true);
    const t = v.trials[0]; const q = t.questions[0];
    expect(t.storyId).toBe('S03'); expect(t.note).toBe(STORY_NOTE); expect(t.story).toMatchObject({ atMs: 300, durationMs: null, beepAtMs: 0 }); expect(t.noise).toBeUndefined();
    expect([q.beepAtMs, q.atMs, q.endMs]).toEqual([18000, 18300, 20000]);
    expect(q.answerWindow).toEqual({ openMs: 20050, endMs: 30050, lengthMs: 10000 });
    expect(q.answer).toMatchObject({ inputMode: 'keyboard', text: '태오', submitBy: 'enter', submitMs: 23000, firstKeyMs: 21000, keyMs: [21000, 21400], endedMs: 23000 });
    expect(q.expected.map((e) => [e.canonical, e.tags])).toEqual([['태오', ['COR']]]); expect(q.tags).toEqual(['COR']);
    expect(q.questionText).toBe(question.question_text); expect(t.lengthMs).toBeGreaterThan(30050);
  });
  it('listening_in_noise adds the noise settings of the story; a wrong answer is tagged by the scorer; no answer entry -> answer null', () => {
    const noise = { type: 'noise', trialId: 'b1s1:story', noiseSeed: 7, talkers: 2, snr_db_target: 10, snr_db_measured: 10.004, lead_in_ms: 1500, tail_ms: 800, target_rms_dbfs: -23, noise: [{ voice: 'x' }] };
    const r = base('listening_in_noise', [noise]); r.data.raw[1] = { ...r.data.raw[1], text: '민수', scoredText: '민수' };
    const t = storyTimeline('listening_in_noise', r).trials[0];
    expect(t.noise).toMatchObject({ seed: 7, snrDbTarget: 10, snrDbMeasured: 10, talkers: 2, leadInMs: 1500, tailMs: 800, targetRmsDbfs: -23 });
    expect(t.questions[0].tags).not.toContain('COR');
    const none = base('recall_answer'); none.data.raw = none.data.raw.filter((x) => x.type !== 'answer');
    expect(storyTimeline('recall_answer', none).trials[0].questions[0].answer).toBeNull();
  });
  it('missing problem snapshot or answer window setting -> the notice', () => {
    expect(storyTimeline('recall_answer', rec('recall_answer', {})).available).toBe(false);
    expect(storyTimeline('recall_answer', { ...base('recall_answer'), data: { ...base('recall_answer').data, settings: {} } }).available).toBe(false);
  });
});

describe('timelineModelFor', () => {
  it('names the four new models; the older visualFor does not return them (nothing is drawn by mistake)', () => {
    expect(timelineModelFor('cheongbaek_flags', rec('cheongbaek_flags', {})).kind).toBe('flags');
    expect(timelineModelFor('shape_direction_switch', rec('shape_direction_switch', {})).kind).toBe('shape');
    expect(timelineModelFor('recall_answer', rec('recall_answer', {})).kind).toBe('story'); expect(timelineModelFor('listening_in_noise', rec('listening_in_noise', {})).kind).toBe('story');
    expect(timelineModelFor('song_word', rec('song_word', {}))).toBeNull();
    for (const a of ['cheongbaek_flags', 'shape_direction_switch', 'recall_answer', 'listening_in_noise']) expect(visualFor(a, rec(a, {}))).toBeNull();
  });
});
