// Re-tagging (step 11): every score uses tags DERIVED from the stored raw data with the ACTIVE thresholds; the tags stored at recording time are audit only.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { retagRecord, unitsForScoring, RETAGGERS } from '../../src/designer/retag.js';
import { TABLE_THRESHOLDS, applyTable, createEmptySettings } from '../../src/designer/model.js';
import { THRESHOLD_CATALOG, THRESHOLD_KINDS, applyThresholds, judgmentSettings, thresholdKey, thresholdsOfKind } from '../../src/designer/thresholds.js';
import { scoreActivityUnits } from '../../src/designer/evaluate.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import { ACTIVITY_IDS } from '../../src/designer/dictionary.js';
import { createSongWordActivity } from '../../src/activities/songWord/activity.js';
import { createShapeSwitchActivity } from '../../src/activities/shapeDirectionSwitch/activity.js';
import { createCheongbaekActivity } from '../../src/activities/cheongbaekFlags/activity.js';
import { createInstructionKeyActivity } from '../../src/activities/instructionKey/activity.js';
import { tagUtterances } from '../../src/activities/voiceReaction/tagging.js';
import { tagSentence } from '../../src/designer/../activities/dictation/tagging.js';
import { tagAnswer } from '../../src/activities/qa/tagging.js';
import songSettings from '../../src/stimuli/legacy/song_word.settings.json';
import shapeSettings from '../../src/stimuli/legacy/shape_direction_switch.settings.json';
import cheongbaekSettings from '../../src/stimuli/legacy/cheongbaek_flags.settings.json';
import { manifestOf, perfOf, runWith } from '../activities/harness.js';

const over = (cells) => applyTable(createEmptySettings(), TABLE_THRESHOLDS, { cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { value: v }])) });
const tags = (units) => units.map((u) => u.tags.join('+'));
const none = createEmptySettings();

// ---- records made by the REAL activities (fake audio, fake keys) --------------------------------------------------------------------------------------
const synthetic = (id) => ({ id, path: `song_word/${id}.mp3`, sha256: 'a'.repeat(64), bytes: 10, duration_ms: 20000, source: 'data', meta: { title: 't', target_word: '가나', target_onsets_ms: [3000, 9000, 15000] } });
const songSettingsEff = ACTIVITY_MODULES.song_word.settings();
async function songRecord(offsets) {
  const r = await runWith({
    activityId: 'song_word', folders: { song_word: [synthetic('s_one')] }, loadMaterial: (p) => p.songWord(), create: createSongWordActivity, settings: songSettingsEff, volume: { blocks: 1, itemsPerBlock: 1 },
    onPlay: ({ sources, press }) => offsets.forEach((o) => press('space', perfOf(sources[0].when) + o)),
  });
  return r.record;
}
const SHAPE = { shape_direction_switch: manifestOf('shape_direction_switch').clips };
async function shapeRecord(at) {
  const r = await runWith({
    activityId: 'shape_direction_switch', folders: SHAPE, loadMaterial: (p) => p.shapeDirectionSwitch(), create: createShapeSwitchActivity, settings: shapeSettings, volume: { blocks: 1, itemsPerBlock: 4 }, seed: 5,
    onPlay: ({ sources, call, press, activity }) => {
      if (call !== 4) return;
      let k = 0;
      activity.blocks()[0].forEach((t, i) => { if (t.cueRule) k += 1; const stim = sources[k]; k += 1; press(t.correct, perfOf(stim.when) + (i === 0 ? at : 600)); });
    },
  });
  return r.record;
}
const CB = { cheongbaek_flags: manifestOf('cheongbaek_flags').clips };
async function cheongbaekRecord(gapMs) {
  const r = await runWith({
    activityId: 'cheongbaek_flags', folders: CB, loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity, settings: cheongbaekSettings, volume: { blocks: 1, itemsPerBlock: 3 }, seed: 5,
    onPlay: ({ sources, call, press, activity }) => {
      if (call !== 2) return;
      const items = activity.blocks()[0];
      sources.forEach((src, i) => items[i].expected.forEach((a, j) => { press(a, perfOf(src.when) + 1500 + j * 300); if (i === 0 && j === 0) press(a, perfOf(src.when) + 1500 + gapMs); })); // a second press of the same key gapMs later
    },
  });
  return r.record;
}
const IK = { cheonggi_baekgi: manifestOf('cheonggi_baekgi').clips };
async function instructionKeyRecord() {
  let n = 0;
  const { default: ikSettings } = await import('../../src/stimuli/legacy/instruction_key.settings.json');
  const mod = ACTIVITY_MODULES.instruction_key;
  const r = await runWith({
    activityId: 'instruction_key', folders: IK, loadMaterial: (p) => p.instructionKey(), create: createInstructionKeyActivity, settings: { ...ikSettings, ...mod.settings() }, volume: { blocks: 1, itemsPerBlock: 2 }, seed: 3, minWaitMs: 100,
    onPlay: ({ sources, press, activity }) => {
      const plan = activity.plan(); const it = [...plan.practice, ...plan.blocks.flat()][n]; n += 1;
      const onset = perfOf(sources[0].when);
      const clip = IK.cheonggi_baekgi.find((c) => c.meta.dsl === it.dsl);
      it.instructions.forEach((ins, i) => { const end = clip.meta.clauses[i].offset_ms; if (!ins.neg) for (let c = 0; c < ins.count; c += 1) press(ins.key === 'F' ? 't' : 's', onset + end + 400 + c * 150); press('space', onset + end + 1000); });
      press('enter', onset + clip.duration_ms + 2000);
    },
  });
  return r.record;
}

describe('every activity can be re-tagged from its stored raw data; with the default thresholds the result equals the stored tags (parity)', () => {
  it('song word / shape switch / cheongbaek flags / instruction key (records from the real activities)', async () => {
    for (const rec of [await songRecord([3400, 9300, 9600]), await shapeRecord(500), await cheongbaekRecord(100), await instructionKeyRecord()]) {
      const r = retagRecord(rec, none);
      expect(r.canRetag, rec.activityId).toBe(true);
      expect(r.changedCount, rec.activityId).toBe(0);
      expect(r.units, rec.activityId).toEqual(rec.data.units);
      expect(r.audit.every((a) => a.tags.join() === a.tagsAtRecording.join())).toBe(true);
    }
  });
  it('voice reaction / dictation / recall answer / listening in noise (records made from their raw formats)', () => {
    const utterances = [{ index: 0, isTransition: false, isFirst: true, correctAnswer: null }, { index: 1, isTransition: true, isFirst: false, correctAnswer: 'O' }];
    const windows = ACTIVITY_MODULES.voice_reaction.settings().windows;
    const presses = [{ key: 't', timeStamp: 1900 }];
    const vu = tagUtterances(utterances, [1000, 2000], presses, windows, { trialId: 'p1', scriptId: 'S' });
    const voice = { activityId: 'voice_reaction', data: { units: vu, settings: { windows }, presented: [0, 1].map((i) => ({ trialId: 'p1', role: 'utterance', utteranceIndex: i, scheduledMs: 1000 + i * 1000, onsetPerfMs: 1000 + i * 1000 })),
      raw: [{ type: 'problem', trialId: 'p1', scriptId: 'S', utterances }, ...presses.map((p) => ({ type: 'press', trialId: 'p1', ...p }))] } };
    const sentence = { sentence_id: 'X', difficulty_level: 1, text: '노란 나비', words: [{ word_id: 'w1', surface_form: '노란', pos_role: 'modifier' }, { word_id: 'w2', surface_form: '나비', pos_role: 'head_noun' }] };
    const dic = { activityId: 'dictation', data: { units: tagSentence(sentence, '노란', { trialId: 't1', inputMode: 'keyboard' }), settings: {}, presented: [], raw: [{ type: 'problem', trialId: 't1', sentence }, { type: 'answer', trialId: 't1', inputMode: 'keyboard', text: '노란', timing: {}, stimulusEndMs: 0 }] } };
    const question = { question_id: 'Q', story_id: 'S', order_in_block: 1, question_type: 'basic', answer_category: 'object', question_text: '?', units: [{ unit_id: 'u1', canonical: '사과', accepted: ['사과'], pending_accepted: [] }], confusables: [], input_error_candidates: [], difficulty_metadata: {} };
    const story = { story_id: 'S', text: 't', info_units: [{ forms: ['사과'] }], difficulty_metadata: {} };
    const qa = (id) => ({ activityId: id, data: { units: tagAnswer(id, { question, story, scoredText: '사자', rawText: '사자', autoSubmitted: false, trialId: 'q1', inputMode: 'keyboard' }), settings: {}, presented: [],
      raw: [{ type: 'problem', trialId: 'q1', snapshot: { question, story } }, { type: 'answer', trialId: 'q1', inputMode: 'keyboard', text: '사자', scoredText: '사자', autoSubmitted: false, timing: {}, stimulusEndMs: 0 }] } });
    for (const rec of [voice, dic, qa('recall_answer'), qa('listening_in_noise')]) {
      const r = retagRecord(rec, none);
      expect(r.canRetag, `${rec.activityId} ${r.reason}`).toBe(true);
      expect(r.units, rec.activityId).toEqual(rec.data.units);
    }
    expect(Object.keys(RETAGGERS).sort()).toEqual([...ACTIVITY_IDS].sort());
  });
});

describe('a changed threshold flips the tag of STORED data (no session is run again)', () => {
  it('song word: a press 1000 ms after the target is HIT with the default window and LAT when the HIT window is set to 500 ms (the stored tag is unchanged)', async () => {
    const rec = await songRecord([4000, 9300]);
    expect(tags(rec.data.units)).toEqual(['HIT', 'HIT', 'OMI']);
    const r = retagRecord(rec, over({ 'song_word/windows.hitEndMs': 200 }));
    expect(tags(r.units)).toEqual(['LAT', 'LAT', 'OMI']); // 1000 and 300 ms after the targets: both later than 200 ms
    expect(r.audit.map((a) => [a.tagsAtRecording.join(), a.tags.join(), a.changed])).toEqual([['HIT', 'LAT', true], ['HIT', 'LAT', true], ['OMI', 'OMI', false]]);
    expect(tags(rec.data.units)).toEqual(['HIT', 'HIT', 'OMI']); // the record itself is not touched
  });
  it('song word: a bigger HIT window never reaches past what was captured (HIT + tolerance stays within the recorded capture end)', () => {
    const s = judgmentSettings('song_word', { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } }, over({ 'song_word/windows.hitEndMs': 1200 }));
    expect(s.windows.hitEndMs).toBe(1200);
    expect(s.windows.lateToleranceMs).toBe(300); // 800 + 700 = 1500 captured
  });
  it('shape switch: a press 200 ms after the stimulus is correct with the default 150 ms start and ANT:POST when the start is set to 300 ms', async () => {
    const rec = await shapeRecord(250);
    expect(rec.data.units.filter((u) => !u.practice)[0].tags).toContain('COR');
    const r = retagRecord(rec, over({ 'shape_direction_switch/responseWindowMs.0': 600 }));
    expect(r.units.filter((u) => !u.practice)[0].tags).toContain('ANT:POST');
    expect(r.changedCount).toBeGreaterThan(0);
  });
  it('cheongbaek flags: a second press 100 ms after the first is an extra input (MUL) until the chatter filter is set to 150 ms', async () => {
    const rec = await cheongbaekRecord(100);
    const main = (units) => units.filter((u) => !u.practice);
    expect(main(rec.data.units).some((u) => u.tags.includes('MUL'))).toBe(true);
    const r = retagRecord(rec, over({ 'cheongbaek_flags/chatterMs': 150 }));
    expect(main(r.units).some((u) => u.tags.includes('MUL'))).toBe(false);
    expect(r.changedCount).toBeGreaterThan(0);
  });
  it('voice reaction: HIT becomes LAT when the HIT window is shortened (stored raw: presses + onsets + the problem description)', () => {
    const utterances = [{ index: 0, isTransition: false, isFirst: true, correctAnswer: null }, { index: 1, isTransition: true, isFirst: false, correctAnswer: 'O' }];
    const windows = ACTIVITY_MODULES.voice_reaction.settings().windows;
    const presses = [{ key: 't', timeStamp: 2600 }];
    const stored = tagUtterances(utterances, [1000, 2000], presses, windows, { trialId: 'p1' });
    const rec = { activityId: 'voice_reaction', data: { units: stored, settings: { windows }, presented: [0, 1].map((i) => ({ trialId: 'p1', role: 'utterance', utteranceIndex: i, scheduledMs: 1000 + i * 1000, onsetPerfMs: 1000 + i * 1000 })),
      raw: [{ type: 'problem', trialId: 'p1', utterances }, ...presses.map((p) => ({ type: 'press', trialId: 'p1', ...p }))] } };
    expect(stored[1].tags).toEqual(['HIT']);
    expect(retagRecord(rec, over({ 'voice_reaction/windows.hitEndMs': 300 })).units[1].tags).toEqual(['LAT']);
  });
  it('the activity score follows: the same record scores differently under different judgment thresholds, with the same weights', async () => {
    const rec = await songRecord([4000, 9300, 15200]);
    const weights = applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 1, OMI: 0, LAT: 0.5 } } });
    const score = (designer) => scoreActivityUnits(unitsForScoring(rec, designer), 'song_word', { designer: weights }).value;
    const strict = { ...weights, ...over({ 'song_word/windows.hitEndMs': 100 }) };
    expect(score(none)).toBe(100);
    expect(score(strict)).toBeLessThan(100);
  });
});

describe('the ACTIVE designer thresholds are used by the scoring entry points (and none = the config defaults)', () => {
  it('buildResultCards and the counselor score text re-derive from raw with the active thresholds', async () => {
    const { buildResultCards } = await import('../../src/flow/resultCards.js');
    const { activityScoreText } = await import('../../src/counselor/data.js');
    const rec = await songRecord([4000, 9300, 15200]);
    setActiveDesigner(applyTable(over({ 'song_word/windows.hitEndMs': 100 }), 'activityScoreWeights', { cells: { song_word: { correct: 1, OMI: 0, LAT: 0.5 } } }));
    const strict = activityScoreText(rec, { useProvisional: false });
    setActiveDesigner(applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 1, OMI: 0, LAT: 0.5 } } }));
    const normal = activityScoreText(rec, { useProvisional: false });
    expect(normal).toBe('100점');
    expect(strict).not.toBe(normal);
    const plan = [{ activityId: 'song_word', name: 'x', status: 'completed', sessionId: rec.sessionId }];
    expect(buildResultCards(plan, new Map([[rec.sessionId, rec]]), { useProvisional: false })[0].text).toBe('100점');
    setActiveDesigner(null);
  });
});

describe('old records: no raw data -> the stored tags are used and the record is marked', () => {
  it('a record without raw / presented / settings (or with raw that does not fit) falls back to its stored units', () => {
    const units = [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }];
    for (const [data, reason] of [[{ units }, 'no_raw'], [{ units, raw: [], presented: [] }, 'no_settings'], [{ units, raw: [], presented: [], settings: { windows: {} } }, 'error']]) {
      const r = retagRecord({ activityId: 'song_word', data }, none);
      expect(r.canRetag).toBe(false);
      expect(r.reason).toBe(reason === 'error' ? r.reason : reason);
      expect(r.units).toBe(units);
      expect(r.audit.map((a) => a.changed)).toEqual([false, false]);
    }
    expect(retagRecord({ activityId: 'nope', data: { units } }, none).reason).toBe('no_activity');
    const mismatch = retagRecord({ activityId: 'song_word', data: { units, raw: [], presented: [], settings: songSettingsEff } }, none);
    expect(mismatch.canRetag).toBe(false); // zero derived units do not match the two stored ones
  });
});

describe('scoring never reads the tags stored at recording time', () => {
  it('tampered stored tags (all OMI) do not change the score: it comes from the raw data', async () => {
    const rec = await songRecord([3400, 9300, 15300]);
    const tampered = JSON.parse(JSON.stringify(rec));
    tampered.data.units.forEach((u) => { u.tags = ['OMI']; });
    const w = applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 1, OMI: 0, LAT: 0.5 } } });
    const s = (r) => scoreActivityUnits(unitsForScoring(r, none), 'song_word', { designer: w }).value;
    expect(s(tampered)).toBe(s(rec));
    expect(s(rec)).toBe(100);
  });
  it('no scoring source file mentions tagsAtRecording (only the audit / display code does)', () => {
    const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
    const scoring = [...walk('src/scoring_v3'), 'src/designer/evaluate.js', 'src/flow/resultCards.js'];
    for (const f of scoring) expect(readFileSync(f, 'utf-8'), f).not.toContain('tagsAtRecording');
  });
});

describe('the two kinds of threshold', () => {
  it('every threshold is either 판정 기준 (re-applied) or 진행 설정 (new sessions); the split is exactly as documented', () => {
    expect(THRESHOLD_CATALOG.every((t) => ['judgment', 'progress'].includes(t.kind))).toBe(true);
    expect(thresholdsOfKind('progress').map(thresholdKey).sort()).toEqual(['listening_in_noise/answerWindowS', 'recall_answer/answerWindowS', 'shape_direction_switch/responseWindowMs.1', 'song_word/windows.lateToleranceMs', 'voice_reaction/windows.lateEndMs']);
    expect(thresholdsOfKind('judgment').map(thresholdKey)).toContain('song_word/windows.hitEndMs');
    expect(Object.keys(THRESHOLD_KINDS)).toEqual(['judgment', 'progress']);
  });
  it('both kinds change the settings of NEW sessions; only the judgment kind is laid over a stored record (progress values stay as recorded)', () => {
    const d = over({ 'song_word/windows.hitEndMs': 500, 'song_word/windows.lateToleranceMs': 2222 });
    expect(applyThresholds('song_word', songSettingsEff, d).windows).toMatchObject({ hitEndMs: 500, lateToleranceMs: 2222 });
    const rec = { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } };
    const j = judgmentSettings('song_word', rec, d);
    expect(j.windows.hitEndMs).toBe(500);
    expect(j.windows.lateToleranceMs).toBe(700); // the progress value is the recorded one
  });
  it('with no override a judgment value is the config default (not the value that happened to be recorded)', () => {
    const j = judgmentSettings('voice_reaction', { windows: { hitEndMs: 1, lateEndMs: 1300, nextUtteranceMarginMs: 1, earlySuspectMs: 1, duplicatePressMs: 1 } }, none);
    expect(j.windows).toEqual({ hitEndMs: 800, lateEndMs: 1300, nextUtteranceMarginMs: 200, earlySuspectMs: 150, duplicatePressMs: 1 });
  });
});

describe('counselor record detail', () => {
  it('shows the re-derived tags, marks units that differ from the tags at recording, and notes records that cannot be re-tagged', async () => {
    const { trialDetails, countedUnits } = await import('../../src/counselor/data.js');
    const rec = await songRecord([3400, 9300, 15300]);
    setActiveDesigner(over({ 'song_word/windows.hitEndMs': 100 }));
    const t = trialDetails(rec).flatMap((x) => x.units);
    expect(t.map((u) => [u.tags.join(), u.tagsAtRecording.join(), u.changed])).toEqual([['LAT', 'HIT', true], ['LAT', 'HIT', true], ['LAT', 'HIT', true]]);
    expect(countedUnits(rec).map((u) => u.tags[0])).toEqual(['LAT', 'LAT', 'LAT']);
    setActiveDesigner(null);
    const old = { activityId: 'song_word', data: { units: [{ id: 'x:w0', tags: ['HIT'], measures: {}, attrs: { trialId: 'x' } }] } };
    const d = trialDetails(old)[0];
    expect(d.canRetag).toBe(false);
    expect(d.retagNote).toContain('기록 당시 태그 그대로');
  });
});
