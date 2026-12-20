// 상세 > 세션 기록: the drawings of the 5 timeline activities (SYNTHETIC records, made-up numbers). Structure only: charts are inline SVG, every chart has its 표로 보기 table.
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { recordDrawing } from '../../src/counselor/frame/recordViews.js';
import { chartWithTable } from '../../src/counselor/frame/screens.js';
import { outcomeOf, songSummary, songTimeline } from '../../src/counselor/frame/visuals.js';
import { buildItem } from '../../src/activities/cheongbaekFlags/items.js';

const rec = (activityId, data) => ({ id: 'r', activityId, kind: 'session', mode: 'regular', data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, ...data } });
const press = (trialId, key, timeStamp) => ({ type: 'press', trialId, key, timeStamp });
const at = (trialId, role, index, onsetPerfMs) => ({ trialId, role, index, clipId: null, onsetPerfMs, scheduledMs: onsetPerfMs });
const draw = (r) => recordDrawing(r, { chartWithTable });
// every mark carries its SHAPE (data-kind): circle = right, cross = wrong, triangle = late, hollow square = none / extra, diamond = shown time
const marks = (el) => [...el.querySelectorAll('.tl-mark')].map((g) => g.getAttribute('data-kind'));

const song = rec('song_word', {
  settings: { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } },
  raw: [{ type: 'song', trialId: 's1', packId: 'p1', targetWord: '봄', targetOnsetsMs: [1000, 5000, 9000] },
    press('s1', 'space', 10000 + 1300), press('s1', 'space', 10000 + 5900), press('s1', 'space', 10000 + 3000)],
  presented: [{ trialId: 's1', role: 'song', index: 0, onsetPerfMs: 10000 }],
});
const voice = rec('voice_reaction', {
  settings: { windows: { hitEndMs: 1000, lateEndMs: 1300, nextUtteranceMarginMs: 200, earlySuspectMs: 150, duplicatePressMs: 50 } },
  raw: [{ type: 'problem', trialId: 'v1', scriptId: 'sc', utterances: [
    { index: 0, speaker: 'A', isReference: true, isFirst: true, isTransition: false, correctAnswer: null, durationMs: 1500 },
    { index: 1, speaker: 'B', isReference: false, isFirst: false, isTransition: true, correctAnswer: 'O', durationMs: 1500 },
    { index: 2, speaker: 'C', isReference: false, isFirst: false, isTransition: true, correctAnswer: 'X', durationMs: 1500 }] },
  press('v1', 't', 23100)],
  presented: [0, 1, 2].map((i) => ({ trialId: 'v1', role: 'utterance', utteranceIndex: i, onsetPerfMs: 20000 + i * 2500 })),
});
const ik = rec('instruction_key', {
  settings: { chatterMs: 0, judgementWindows: { cor: { isSet: false }, lat: { isSet: false } } },
  raw: [{ type: 'trial', trialId: 'practice1', practice: true, dsl: 'F1', clipId: 'c0', clauseEndMs: [1500], endMs: 15000 + 3000 },
    { type: 'trial', trialId: 'i1', practice: false, dsl: 'F2,J1', clipId: 'c', clauseEndMs: [2000, 3800], endMs: 25000 + 5000 },
    press('i1', 't', 25000 + 3000), press('i1', 't', 25000 + 3300), press('i1', 'space', 25000 + 3600), press('i1', 's', 25000 + 4200)],
  presented: [{ trialId: 'practice1', role: 'instruction', index: 0, onsetPerfMs: 15000 }, { trialId: 'i1', role: 'instruction', index: 0, onsetPerfMs: 25000 }],
});
const described = (spec) => { const it = buildItem(spec); return { itemId: it.itemId, kind: it.kind, text: it.text, expected: it.expected, forbidden: it.forbidden, parts: it.parts, clipId: null, decisionMs: it.parts.map((_, i) => 600 + i * 1000), decisionSource: 'estimate' }; };
const flags = rec('cheongbaek_flags', {
  settings: { chatterMs: 30 },
  raw: [{ type: 'block', trialId: 'practice1', practice: true, intervalMs: 4000, windowLensMs: [4000], leadInMs: 1000, items: [described([['bu', false]])] },
    { type: 'block', trialId: 'b1', practice: false, intervalMs: 4000, windowLensMs: [4000, 4500], leadInMs: 1000, items: [described([['bu', false]]), described([['wd', false]])] },
    press('b1', 'bu', 31500), press('b1', 'wu', 35200)],
  presented: [at('practice1', 'instruction', 0, 5000), at('b1', 'instruction', 0, 30000), at('b1', 'instruction', 1, 34000)],
});
const trial = (over = {}) => ({ index: 0, rule: 'shape', cueRule: 'shape', cueType: 'cue', position: 1, correct: 't', otherRuleCorrect: 'wu', stimulusWord: '세모 위', practice: false, phase: null, placeholder: false, wordOnsets: { shapeMs: 100, directionMs: 500, source: 'estimate' }, ...over });
const shape = rec('shape_direction_switch', {
  settings: { responseWindowMs: [150, 2000] },
  raw: [{ type: 'block', trialId: 'b1', practice: false, windowLensMs: [5000, 5000], trials: [trial(), trial({ index: 1, rule: 'direction', cueRule: null, cueType: null, position: 2, correct: 'wu', otherRuleCorrect: 't' })] },
    press('b1', 't', 11800), press('b1', 'wd', 16400)],
  presented: [at('b1', 'cue', 0, 10000), at('b1', 'stimulus', 0, 11000), at('b1', 'stimulus', 1, 15000)],
});

describe('recordDrawing: song_word', () => {
  it('M / N summary, one row per song named by its target word, answer windows as bands, target and press marks, legend, 표로 보기', () => {
    const el = draw(song);
    expect(el.querySelector('.drawing-summary').textContent).toContain('맞춘 횟수 1 / 전체 제시어 횟수 3');
    expect(songSummary(songTimeline(song).trials)).toEqual({ hit: 1, late: 1, total: 3 });
    expect(el.querySelector('svg.chart-timeline')).toBeTruthy(); expect(el.textContent).toContain('제시어 봄');
    expect(el.querySelectorAll('.tl-band').length).toBe(6);
    expect(marks(el)).toEqual(expect.arrayContaining(['diamond', 'square', 'circle', 'triangle', 'cross']));
    expect(el.querySelectorAll('.visual-legend li svg').length).toBeGreaterThanOrEqual(5);
    expect(el.querySelector('.chart-table-toggle')).toBeTruthy(); expect(el.querySelector('table.chart-table')).toBeTruthy();
  });
});

describe('recordDrawing: voice_reaction', () => {
  it('per problem: coloured speaker segments with letters, correct windows with the right key, the O / X presses, length and number of speaker changes', () => {
    const el = draw(voice);
    expect(el.querySelector('.drawing-summary').textContent).toContain('화자 바뀜 2회'); expect(el.querySelector('.drawing-summary').textContent).toContain('문제 길이 6.5초');
    const fills = [...el.querySelectorAll('.tl-band')].filter((g) => g.querySelector('title')?.textContent.startsWith('화자')).map((g) => g.querySelector('rect').getAttribute('fill'));
    expect(fills).toHaveLength(3); expect(new Set(fills).size).toBe(3); // A, B, C: one colour each
    expect(el.textContent).toMatch(/A.*B.*C/s);
    expect(marks(el)).toContain('circle'); // the first O press at the first speaker change was right
    expect(marks(el)).toContain('square'); // the second change was not answered
    expect(el.querySelector('.chart-table-toggle')).toBeTruthy();
  });
});

describe('recordDrawing: instruction_key', () => {
  it('keeps the timeline chart and adds a per-sentence table (words from the DSL, expected vs pressed, results); practice is not shown', () => {
    const el = draw(ik);
    const rows = [...el.querySelectorAll('.drawing-table tbody tr')];
    expect(rows).toHaveLength(1); expect(rows[0].textContent).toContain('세모 2번'); expect(rows[0].textContent).toContain('네모 1번');
    expect(rows[0].textContent).toContain('세모, 세모, 스페이스, 네모');
    expect(el.querySelector('svg.chart-timeline')).toBeTruthy(); expect(el.querySelector('.chart-table-toggle')).toBeTruthy();
    expect(el.textContent).not.toContain('F1');
  });
});

describe('recordDrawing: cheongbaek_flags', () => {
  it('per block: a row per instruction with its answer window band, the press marks (labelled with the key), the result, expected / forbidden keys in the table; practice is not drawn', () => {
    const el = draw(flags);
    expect(el.querySelectorAll('section.drawing-block')).toHaveLength(1);
    expect(el.querySelectorAll('.tl-band')).toHaveLength(2);
    expect(marks(el)).toEqual(expect.arrayContaining(['circle', 'cross'])); // right press, wrong press
    expect(el.textContent).toContain('1번 맞음'); expect(el.textContent).toContain('파랑 위');
    const heads = [...el.querySelectorAll('table.chart-table th')].map((t) => t.textContent);
    expect(heads).toEqual(expect.arrayContaining(['기대 키', '금지 키', '누른 키', '결과', '반응시간(ms)']));
    expect(el.querySelectorAll('.visual-legend li')).toHaveLength(4);
  });
});

describe('recordDrawing: shape_direction_switch', () => {
  it('per block: a row per item (rule in the row name), cue and stimulus marks, the answer band, correct vs pressed key and the result in the table', () => {
    const el = draw(shape);
    expect(el.textContent).toContain('1번 모양'); expect(el.textContent).toContain('2번 방향');
    expect(marks(el)).toEqual(expect.arrayContaining(['square', 'diamond', 'circle']));
    const heads = [...el.querySelectorAll('table.chart-table th')].map((t) => t.textContent);
    expect(heads).toEqual(expect.arrayContaining(['규칙', '단서', '자극', '정답 키', '누른 키', '결과', '반응시간(ms)']));
    const cells = [...el.querySelectorAll('table.chart-table tbody tr')].map((r) => r.textContent);
    expect(cells[0]).toContain('세모 위'); expect(cells[1]).toContain('흰색 아래'); // the second item was answered with the wrong key
    expect(el.querySelectorAll('.visual-legend li').length).toBe(6);
  });
});

describe('recordDrawing: edges', () => {
  it('no model for the other activities and nothing drawn when the data is missing; no "판정" wording', () => {
    for (const a of ['recall_answer', 'listening_in_noise', 'dictation']) expect(draw(rec(a, {}))).toBeNull(); // no data -> nothing
    for (const a of ['song_word', 'voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch']) expect(draw(rec(a, {}))).toBeNull();
    for (const r of [song, voice, ik, flags, shape]) expect(draw(r).textContent).not.toContain('판정');
  });
  it('outcomeOf: no key = none, late, right (COR / CRJ / HIT), anything else wrong, no tag = null', () => {
    expect([['OMI'], ['COR', 'LAT'], ['COR'], ['CRJ'], ['HIT'], ['FLG'], []].map(outcomeOf)).toEqual(['none', 'late', 'right', 'right', 'right', 'wrong', null]);
  });
});
