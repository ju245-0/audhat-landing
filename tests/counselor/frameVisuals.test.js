// The four activity views of the counselor frame: pure models over SYNTHETIC raw events (made-up numbers, no real participant).
import { describe, expect, it } from 'vitest';
import { NO_RAW_NOTICE, PREDICATE_NOTE, dictationChips, instructionTable, instructionTimeline, songTable, songTimeline, visualFor, voiceMap, voiceTable } from '../../src/counselor/frame/visuals.js';
import { instructionItems, songItems, voiceItems } from '../../src/counselor/frame/timelineChart.js';

const rec = (activityId, data) => ({ id: 'r', activityId, kind: 'session', mode: 'regular', data: { status: 'completed', units: [], raw: [], presented: [], settings: {}, ...data } });
const press = (trialId, key, timeStamp) => ({ type: 'press', trialId, key, timeStamp });

describe('songTimeline', () => {
  const song = rec('song_word', {
    settings: { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } },
    raw: [{ type: 'song', trialId: 's1', packId: 'p1', targetWord: '봄', targetOnsetsMs: [1000, 5000] },
      press('s1', 'space', 10000 + 1300), press('s1', 'space', 10000 + 1400), press('s1', 'space', 10000 + 3000), press('s1', 'space', 10000 + 5900), press('s1', 't', 10000 + 7000)],
    presented: [{ trialId: 's1', role: 'song', index: 0, onsetPerfMs: 10000 }],
  });
  it('windows come from the scorer; each press is named with the scorer (hit / late / repeat / stray / other)', () => {
    const v = songTimeline(song); expect(v.available).toBe(true);
    const t = v.trials[0];
    expect(t.targetWord).toBe('봄'); expect(t.targets.map((x) => [x.atMs, x.hitEndMs, x.lateEndMs])).toEqual([[1000, 800, 1500], [5000, 800, 1500]]);
    expect(t.targets.map((x) => x.tags)).toEqual([['HIT', 'MUL', 'ADI'], ['LAT']]);
    expect(t.presses.map((p) => [p.atMs, p.kind])).toEqual([[1300, 'hit'], [1400, 'repeat'], [3000, 'stray'], [5900, 'late'], [7000, 'other']]);
    expect(t.lengthMs).toBeGreaterThan(7000);
  });
  it('the table lists targets and presses in time order; items carry bands, lines and one mark per press', () => {
    const t = songTimeline(song).trials[0]; const tb = songTable(t);
    expect(tb.rows[0][0]).toBe('찾을 단어'); expect(tb.rows.filter((r) => r[0] === '누름')).toHaveLength(5);
    const it = songItems(t); expect(it.items.filter((i) => i.type === 'mark')).toHaveLength(5); expect(it.items.filter((i) => i.type === 'band')).toHaveLength(4);
  });
  it('missing raw data, missing song onset or missing windows -> one-line notice, not an empty chart', () => {
    for (const r of [rec('song_word', {}), rec('song_word', { ...song.data, presented: [] }), rec('song_word', { ...song.data, settings: {} })]) {
      const v = songTimeline(r); expect(v.available).toBe(false); expect(v.notice).toBe(NO_RAW_NOTICE);
    }
  });
});

describe('voiceMap', () => {
  const voice = rec('voice_reaction', {
    settings: { windows: { hitEndMs: 1000, lateEndMs: 1300, nextUtteranceMarginMs: 200, earlySuspectMs: 150, duplicatePressMs: 50 } },
    raw: [{ type: 'problem', trialId: 'v1', scriptId: 'sc', utterances: [
      { index: 0, speaker: 'A', isReference: true, isFirst: true, isTransition: false, correctAnswer: null, durationMs: 1500 },
      { index: 1, speaker: 'B', isReference: false, isFirst: false, isTransition: true, correctAnswer: 'O', durationMs: 1500 }] },
    press('v1', 't', 23100), press('v1', 'bu', 23200)],
    presented: [{ trialId: 'v1', role: 'utterance', utteranceIndex: 0, onsetPerfMs: 20000 }, { trialId: 'v1', role: 'utterance', utteranceIndex: 1, onsetPerfMs: 22500 }],
  });
  it('per utterance: onset, length, correct answer, the scorer\'s result, first response; presses keep key and O/X', () => {
    const v = voiceMap(voice); expect(v.available).toBe(true);
    const t = v.trials[0];
    expect(t.utterances.map((u) => [u.atMs, u.durationMs, u.correctAnswer, u.tags])).toEqual([[0, 1500, null, ['CRJ']], [2500, 1500, 'O', ['HIT']]]);
    expect(t.utterances[1]).toMatchObject({ answer: 'O', rtMs: 600, respondedAtMs: 3100, isTransition: true });
    expect(t.presses).toEqual([{ atMs: 3100, key: 't', answer: 'O' }, { atMs: 3200, key: 'bu', answer: null }]);
    expect(voiceTable(t).rows.some((r) => r[2].includes('정답 O'))).toBe(true);
    expect(voiceItems(t).items.filter((i) => i.type === 'mark')).toHaveLength(3); // 1 response marker + 2 presses
  });
  it('partial raw data (onsets missing) -> notice', () => { expect(voiceMap(rec('voice_reaction', { ...voice.data, presented: [] })).available).toBe(false); });
});

describe('instructionTimeline', () => {
  const ik = rec('instruction_key', {
    settings: { chatterMs: 0, judgementWindows: { cor: { isSet: false }, lat: { isSet: false } } },
    raw: [{ type: 'trial', trialId: 'i1', practice: false, dsl: 'F2,J1', clipId: 'c', clauseEndMs: [2000, 3800], endMs: 15000 + 5000 },
      press('i1', 't', 15000 + 3000), press('i1', 't', 15000 + 3300), press('i1', 'space', 15000 + 3600), press('i1', 's', 15000 + 4200), press('i1', 's', 15000 + 9000)],
    presented: [{ trialId: 'i1', role: 'instruction', index: 0, onsetPerfMs: 15000 }],
  });
  it('onset = 0, clause ends, trial end, presses by key name; results from the scorer; presses after the end are flagged', () => {
    const v = instructionTimeline(ik); expect(v.available).toBe(true);
    const t = v.trials[0];
    expect(t.endMs).toBe(5000); expect(t.clauseEndMs).toEqual([2000, 3800]);
    expect(t.instructions.map((i) => [i.keyName, i.count, i.tags, i.rtMs])).toEqual([['세모', 2, ['COR'], 1000], ['네모', 1, ['COR'], 400]]);
    expect(t.presses.map((p) => [p.name, p.atMs, p.inTrial])).toEqual([['세모', 3000, true], ['세모', 3300, true], ['스페이스', 3600, true], ['네모', 4200, true], ['네모', 9000, false]]);
    expect(instructionTable(t).rows[0]).toEqual(['지시 시작', '0.00초', 'F2,J1']);
    expect(instructionItems(t).items.filter((i) => i.type === 'vline')).toHaveLength(3);
  });
  it('the predicate-start marker is not drawn (not recorded): only a note text exists', () => {
    expect(PREDICATE_NOTE).toBe('술어 시작 표시는 기록에 없어 표시하지 않습니다');
    expect(JSON.stringify(instructionItems(instructionTimeline(ik).trials[0]))).not.toContain('술어');
  });
  it('no trial rows -> notice', () => { expect(instructionTimeline(rec('instruction_key', {})).notice).toBe(NO_RAW_NOTICE); });
});

describe('dictationChips', () => {
  const sentence = { text: '아이가 공을 찼다', words: [{ word_id: 'w1', surface_form: '아이가', pos_role: 'subject' }, { word_id: 'w2', surface_form: '공을', pos_role: 'object' }, { word_id: 'w3', surface_form: '찼다', pos_role: 'verb' }] };
  const dict = (text) => rec('dictation', { raw: [{ type: 'problem', trialId: 'd1', sentence }, { type: 'answer', trialId: 'd1', inputMode: 'keyboard', text }] });
  it('per-word state and the error positions come from classifyTrialErrors', () => {
    const v = dictationChips(dict('아이가 찼다')); expect(v.available).toBe(true);
    expect(v.trials[0].words.map((w) => [w.text, w.state])).toEqual([['아이가', 'ok'], ['공을', 'omission'], ['찼다', 'ok']]);
    expect(v.trials[0].words[1].role).toBe('object'); expect(v.errorCount).toBe(1); expect(v.byType.omission).toBe(1);
    expect(v.positions.reduce((n, p) => n + p.count, 0)).toBe(1); expect(v.positions.find((p) => p.count === 1).key).toBe('middle');
  });
  it('a perfect answer has no errors and an inserted word is listed apart', () => {
    expect(dictationChips(dict('아이가 공을 찼다')).errorCount).toBe(0);
    const v = dictationChips(dict('아이가 큰 공을 찼다')); expect(v.trials[0].inserted.map((x) => x.text)).toEqual(['큰']);
  });
  it('no answer or no sentence -> notice', () => { expect(dictationChips(rec('dictation', { raw: [{ type: 'problem', trialId: 'd1', sentence }] })).available).toBe(false); });
});

describe('visualFor', () => {
  it('only the four activities have a view; the others get null', () => {
    expect(visualFor('recall_answer', rec('recall_answer', {}))).toBeNull(); expect(visualFor('song_word', rec('song_word', {})).kind).toBe('song');
  });
});

describe('label placement never sits under a mark (voice map, cell 3)', () => {
  it('moves the label to the side away from the mark, or shortens it when both sides touch', async () => {
    const { labelPlace } = await import('../../src/counselor/frame/timelineChart.js');
    const x0 = 100; const w = 57;
    const left = labelPlace('3 O', x0, w, [x0 + 8]); // mark near the left end -> label at the right end
    expect(left.anchor).toBe('end');
    const right = labelPlace('3 O', x0, w, [x0 + w - 8]); // mark near the right end -> label at the left end
    expect(right.anchor).toBe('start');
    const both = labelPlace('3 O', x0, w, [x0 + 28]); // mark in the middle touches both -> first word only
    expect(both.text).toBe('3');
    const free = labelPlace('3 O', x0, w, []); expect(free.text).toBe('3 O');
  });
});
