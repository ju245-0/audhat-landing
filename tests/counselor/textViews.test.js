// 상세 > 세션 기록: the drawings of the 3 text activities (SYNTHETIC records). Structure only.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { recordDrawing } from '../../src/counselor/frame/recordViews.js';
import { chartWithTable } from '../../src/counselor/frame/screens.js';
import { saidWords, storyChartSpec, outcomeBadge } from '../../src/counselor/frame/textViews.js';
import { storyTimeline } from '../../src/counselor/frame/visuals.js';
import recallBank from '../../src/stimuli/legacy/recall_answer.bank.json';

const rec = (activityId, data) => ({ id: 'r', activityId, kind: 'session', mode: 'regular', data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, ...data } });
const at = (trialId, role, index, onsetPerfMs) => ({ trialId, role, index, clipId: null, onsetPerfMs, scheduledMs: onsetPerfMs });
const draw = (r) => recordDrawing(r, { chartWithTable });
const story = recallBank.regular.stories.find((s) => s.story_id === 'S03'); const question = recallBank.regular.questions.find((q) => q.question_id === 'S03Q1');
const snap = { question: { question_id: question.question_id, story_id: 'S03', question_type: question.question_type, question_text: question.question_text, units: question.units, difficulty_metadata: {} },
  story: { story_id: 'S03', text: story.text, info_units: story.info_units, difficulty_metadata: {} } };
const storyRec = (activityId, text, extra = []) => rec(activityId, {
  settings: { answerWindowS: 10 },
  raw: [{ type: 'problem', trialId: 'b1s1q1', storyId: 'S03', questionId: 'S03Q1', snapshot: snap },
    { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', text, scoredText: text, stimulusEndMs: 30000, openedMs: 30050, submitBy: 'enter', submitMs: 33000, autoSubmitted: false,
      timing: { firstKeydownMs: 31000, inputEvents: [{ timeStamp: 31000 }, { timeStamp: 31400 }], endedMs: 33000 }, error: null }, ...extra],
  presented: [at('b1s1:story', 'story_beep', 0, 10000), at('b1s1:story', 'story', 1, 10300), at('b1s1q1', 'question_beep', 0, 28000), at('b1s1q1', 'question', 1, 28300)],
});
const noise = { type: 'noise', trialId: 'b1s1:story', noiseSeed: 7, talkers: 2, snr_db_target: 10, snr_db_measured: 10.004, lead_in_ms: 1500, tail_ms: 800, target_rms_dbfs: -23, noise: [{ voice: 'x' }] };

describe('recall_answer / listening_in_noise drawing', () => {
  it('story band + one row per question: Q label, user answer, correct answer, result badge (shape + word), timing, 지문 보기', () => {
    const el = draw(storyRec('recall_answer', '태오'));
    expect(el.querySelector('.drawing-note, .note').textContent).toContain('이야기 소리는 한 덩어리');
    const row = el.querySelector('table.story-answers tbody tr');
    expect(row.querySelector('th').textContent).toBe('Q1'); expect(row.textContent).toContain('태오'); expect(row.querySelector('[data-outcome="right"]').textContent).toContain('● 맞음');
    expect(row.textContent).toContain('첫 입력 21.0초');
    expect(el.querySelector('svg.chart-timeline')).toBeTruthy(); expect(el.querySelectorAll('.tl-band').length).toBeGreaterThanOrEqual(2);
    expect(el.querySelectorAll('.reveal-btn').length).toBe(1);
    const btn = el.querySelector('.reveal-btn'); const box = el.querySelector('.reveal-box'); expect(box.hidden).toBe(true);
    btn.click(); expect(box.hidden).toBe(false); expect(box.textContent).toContain(story.text.slice(0, 10));
  });
  it('a wrong answer gets the wrong badge; 소음 보기 only for listening_in_noise and only with noise data', () => {
    const r = draw(storyRec('listening_in_noise', '민수', [noise]));
    expect(r.querySelector('table.story-answers [data-outcome]').getAttribute('data-outcome')).toBe('wrong');
    expect([...r.querySelectorAll('.reveal-btn')].map((b) => b.textContent)).toEqual(['지문 보기', '소음 보기']);
    expect(r.querySelector('.noise-settings').textContent).toContain('목표 SNR(dB)'); expect(r.querySelector('.noise-settings').textContent).toContain('말하는 사람 수');
    expect([...draw(storyRec('listening_in_noise', '민수')).querySelectorAll('.reveal-btn')].map((b) => b.textContent)).toEqual(['지문 보기']);
    expect([...draw(storyRec('recall_answer', '민수', [noise])).querySelectorAll('.reveal-btn')].map((b) => b.textContent)).toEqual(['지문 보기']);
  });
  it('the chart spec has the story as ONE band ending at the first question; no answer entry -> a no-answer row; nothing for a record without data; no "판정"', () => {
    const t = storyTimeline('recall_answer', storyRec('recall_answer', '태오')).trials[0]; const spec = storyChartSpec(t);
    expect(spec.rows).toEqual(['이야기', '질문 1']); expect(spec.items.filter((i) => i.row === 0)).toHaveLength(1);
    const none = storyRec('recall_answer', '태오'); none.data.raw = none.data.raw.filter((x) => x.type !== 'answer');
    expect(draw(none).textContent).toContain('답 기록 없음');
    expect(draw(rec('recall_answer', {}))).toBeNull();
    expect(draw(storyRec('recall_answer', '태오')).textContent).not.toContain('판정');
    expect(outcomeBadge([]).textContent).toBe('-');
  });
});

describe('dictation drawing', () => {
  const sentence = { text: '아이가 공을 찼다', words: [{ word_id: 'w1', surface_form: '아이가', pos_role: 'subject' }, { word_id: 'w2', surface_form: '공을', pos_role: 'object' }, { word_id: 'w3', surface_form: '찼다', pos_role: 'verb' }] };
  const dict = (text) => rec('dictation', { raw: [{ type: 'problem', trialId: 'd1', sentence }, { type: 'answer', trialId: 'd1', inputMode: 'keyboard', text }] });
  it('two chip lines: 제시문 with the missing word marked, 입력문 with the inserted word marked; state is also written as text', () => {
    const om = draw(dict('아이가 찼다'));
    expect([...om.querySelectorAll('.chip-line-original .word-chip')].map((c) => c.getAttribute('data-state'))).toContain('omission');
    const el = draw(dict('아이가 공을 큰 찼다'));
    const said = [...el.querySelectorAll('.chip-line-said .word-chip')]; expect(said.map((c) => c.textContent.trim().split(' ')[0])).toEqual(['아이가', '공을', '큰', '찼다']);
    expect(said.some((c) => c.getAttribute('data-state') === 'insertion' && c.textContent.includes('끼어듦'))).toBe(true);
    expect(el.textContent).toContain('오류 위치 분포'); expect(el.querySelector('table.chart-table')).toBeTruthy();
  });
  it('a perfect answer has no error chart; saidWords marks tokens by the scorer\'s response forms; no data -> null', () => {
    expect(draw(dict('아이가 공을 찼다')).textContent).toContain('오류가 없어요');
    expect(saidWords({ said: '가 나', errors: [{ type: 'substitution', said: '나' }] })).toEqual([{ text: '가', state: 'ok' }, { text: '나', state: 'substitution' }]);
    expect(draw(rec('dictation', {}))).toBeNull();
  });
});
