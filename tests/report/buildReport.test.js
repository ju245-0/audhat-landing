// Counselor report model (Phase R1): synthetic records only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import designerPreset from '../../src/config/designerPreset.json';
import { loadPreset } from '../../src/designer/seed.js';
import { buildReport, describeTimes, pairsOf } from '../../src/report/buildReport.js';

const NOW = '2026-11-20T03:00:00.000Z'; // 12:00 KST on 2026-11-20
const unit = (id, tags, rt = 500, extra = {}) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] }, ...extra });
const session = (over = {}) => ({
  id: over.id ?? 'S1', userId: 'S-0001', activityId: 'cheongbaek_flags', sessionId: over.id ?? 'S1', kind: 'session', recordedAt: '2026-11-20T01:00:00.000Z', mode: 'regular',
  partial: false, completedTrials: 3,
  data: { status: 'completed', units: [unit('t0:a', ['COR'], 400), unit('t1:a', ['OMI'], null), unit('t2:a', ['COR'], 600)], raw: [], presented: [], settings: {}, ...(over.data ?? {}) },
  ...Object.fromEntries(Object.entries(over).filter(([k]) => !['data', 'id'].includes(k))),
});
const flow = (over = {}) => ({ id: over.id ?? 'F1', userId: 'S-0001', activityId: 'daily_flow', kind: 'flow', recordedAt: '2026-11-20T00:30:00.000Z', mode: 'regular', data: { status: 'completed', startedAt: '2026-11-20T00:00:00.000Z', day: '2026-11-20', plan: [], ...(over.data ?? {}) } });
const preset = loadPreset(designerPreset).settings; // the example preset: scoring works, every value is an example

describe('empty and partial data', () => {
  it('no records: every section answers "자료 없음", nothing throws, the model is plain JSON', () => {
    const r = buildReport({ records: [], settings: null, now: NOW });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    expect(r.summary.situation.empty).toBe(true);
    expect(r.progress.windows.map((w) => [w.key, w.empty, w.emptyText])).toEqual([['1d', true, '자료 없음'], ['2d', true, '자료 없음'], ['1w', true, '자료 없음']]);
    expect(r.reactionTime.empty).toBe(true); expect(r.allocation.empty).toBe(true); expect(r.errorTypes).toEqual([]);
    expect(r.pairs.pairs.every((p) => p.bothHaveData === false && p.emptyText === '자료 없음')).toBe(true);
    expect(r.notice).toBe('이 리포트는 전문가 판단을 돕는 자료이며 진단 자체가 아닙니다.');
  });
  it('windows: a session 3 days ago is in the 1-week window only; a custom range adds its own window and cuts everything else', () => {
    const old = session({ id: 'old', recordedAt: '2026-11-17T01:00:00.000Z' });
    const r = buildReport({ records: [old], settings: preset, now: NOW });
    expect(r.progress.windows.map((w) => [w.key, w.sessions])).toEqual([['1d', 0], ['2d', 0], ['1w', 1]]);
    expect(r.progress.windows[0].elements.attention_selective ?? Object.values(r.progress.windows[0].elements)[0]).toMatchObject({ status: 'none' });
    const cut = buildReport({ records: [old, session({ id: 'new' })], settings: preset, now: NOW, range: { from: '2026-11-20T00:00:00.000Z', to: '2026-11-20T14:59:59.000Z' } });
    expect(cut.summary.situation.sessions).toBe(1);
    expect(cut.progress.windows.map((w) => w.key)).toEqual(['1d', '2d', '1w', 'custom']);
  });
  it('other modes are not mixed in; practice and invalid units are not counted', () => {
    const r = buildReport({ records: [session({ id: 'T', mode: 'test' }), session({ id: 'P', data: { units: [unit('p:a', ['COR'], 300, { practice: true }), unit('t0:a', ['WRG'], 800, { invalid: true }), unit('t1:a', ['COR'], 500)] } })], settings: null, now: NOW });
    expect(r.summary.situation.sessions).toBe(1);
    expect(r.errorTypes[0]).toMatchObject({ units: 1, correct: 1 });
    expect(r.dataQuality.invalidTrials).toBe(1);
  });
  it('without settings the scores are not invented: element values are "none", the notice says why', () => {
    const r = buildReport({ records: [session()], settings: null, now: NOW });
    expect(r.progress.windows[2].elements && Object.values(r.progress.windows[2].elements).every((e) => e.value === null)).toBe(true);
    expect(r.summary.assessment.unsetNote).toMatch(/계산할 수 없어요/);
    expect(r.basis.noSettings).toBe(true);
  });
});

describe('scores come from the settings in force (never stored)', () => {
  it('the example preset gives an activity score and the "예시" flag; the model carries no stored score', () => {
    const rec = session();
    const r = buildReport({ records: [rec], settings: preset, now: NOW });
    expect(r.progress.windows[2].activities.cheongbaek_flags.status).toBe('ok');
    expect(r.basis.usesExample).toBe(true); expect(r.basis.exampleNote).toBe('예시 가중치로 계산됨');
    expect(JSON.stringify(rec)).not.toMatch(/activityScore|"score"/); // the input record has none
    expect(r.basis.settingsInForce).toMatchObject({ version: preset.settingsVersion ?? null });
  });
  it('records from two settings versions: both are listed with their session counts, and the version in force is the one given', () => {
    const v = (version) => ({ ownerType: 'DESIGNER', ownerId: 'D-0001', version, source: 'server' });
    const records = [session({ id: 'a', settingsUsed: v(1) }), session({ id: 'b', settingsUsed: v(2), recordedAt: '2026-11-20T02:00:00.000Z' }), session({ id: 'c', settingsUsed: v(2), recordedAt: '2026-11-20T02:10:00.000Z' }), session({ id: 'd' })];
    const r1 = buildReport({ records, settings: { ...preset, settingsVersion: 2 }, now: NOW });
    expect(r1.basis.mixedVersions).toBe(true);
    expect(r1.basis.recordSettings.map((x) => [x.version, x.sessions]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([[1, 1], [2, 2], [null, 1]]);
    expect(r1.basis.settingsInForce.version).toBe(2);
    const r2 = buildReport({ records, settings: { ...preset, settingsVersion: 5 }, now: NOW });
    expect(r2.basis.settingsInForce.version).toBe(5); // same raw records, another version in force: re-scored, nothing stored
  });
  it('re-scoring: tags that change when the raw data are re-derived are counted (unit-level audit)', () => {
    const r = buildReport({ records: [session()], settings: preset, now: NOW });
    expect(r.basis.rescoring).toMatchObject({ sessionsNotRetaggable: 1, sessionsWithChangedTags: 0 }); // synthetic: no raw data to re-derive from
  });
});

describe('reaction time (processing speed)', () => {
  it('mean, sample SD, median, bins; kept apart from the ratio scores; speech-capable activities are marked approximate', () => {
    expect(describeTimes([400, 600])).toMatchObject({ n: 2, mean: 500, median: 500, sd: 141.4, min: 400, max: 600 });
    expect(describeTimes([]).n).toBe(0);
    const d = session({ id: 'D', activityId: 'dictation', data: { units: [unit('t0:a', ['COR'], 1000), unit('t1:a', ['COR'], 2000)] } });
    const r = buildReport({ records: [session(), d], settings: preset, now: NOW });
    const c = r.reactionTime.activities.find((a) => a.activityId === 'cheongbaek_flags');
    expect(c).toMatchObject({ approx: false, n: 2, mean: 500 });
    expect(c.bins.reduce((n, b) => n + b.count, 0)).toBe(2);
    expect(r.reactionTime.activities.find((a) => a.activityId === 'dictation').approx).toBe(true);
    expect(r.reactionTime.overallExact.n).toBe(2); // the approximate activity is not in the exact overall
    expect(Object.keys(r.progress.windows[2].elements)).not.toContain('processing_speed');
  });
});

describe('data quality and activity notes (only what the raw records hold)', () => {
  const answer = (trialId, inputMode, error = null) => ({ type: 'answer', trialId, inputMode, error: error ? { code: error } : null, text: '' });
  it('speech errors, mixed input in one session, skips, focus loss, aborts and interrupted days are counted; missing fields are listed, not invented', () => {
    const speechRec = session({ id: 'Q', activityId: 'recall_answer', data: { raw: [answer('t0', 'speech', 'not-allowed'), answer('t1', 'keyboard'), { type: 'skipped', trialId: 't2' }, { type: 'focusLoss', trialId: 't1' }, { type: 'interruption', trialId: 't1' }] } });
    const aborted = session({ id: 'X', partial: true, data: { status: 'aborted', errorOccurred: true, abortForced: true } });
    const r = buildReport({ records: [speechRec, aborted, flow({ data: { status: 'interrupted' } })], settings: preset, now: NOW });
    expect(r.dataQuality.speech).toMatchObject({ sessionsWithSpeech: 1, recognitionErrors: 1, sessionsMixedInput: 1, keyboardAnswers: 1 });
    expect(r.dataQuality).toMatchObject({ focusLossEvents: 1, interruptions: 1, abortedSessions: 1, forcedSaves: 1, interruptedDaySessions: 1 });
    expect(r.dataQuality.activitiesWithErrors.map((a) => a.activityId)).toEqual(['cheongbaek_flags']);
    expect(r.dataQuality.missing.join(' ')).toMatch(/탭을 닫은 순간.*닫힘 표시/);
    const note = r.activityNotes.find((n) => n.activityId === 'recall_answer');
    expect(note).toMatchObject({ skips: 1, speechErrors: 1, mixedInputSessions: 1 });
    expect(note.notes.join(' ')).toMatch(/음성과 키보드가 섞인/);
    expect(r.activityNotes.find((n) => n.activityId === 'cheongbaek_flags').notes.join(' ')).toMatch(/중단/);
  });
});

describe('error types, allocation, summary', () => {
  it('tag counts and ratios per activity with Korean labels; aux tags are marked', () => {
    const r = buildReport({ records: [session({ data: { units: [unit('a:1', ['COR']), unit('a:2', ['OMI']), unit('a:3', ['OMI', 'ADI'].slice(0, 1)), unit('a:4', ['LAT'])] } })], settings: null, now: NOW });
    const a = r.errorTypes[0];
    expect(a.tags.find((t) => t.tag === 'OMI')).toMatchObject({ count: 2, ratio: 0.5, label: '빠뜨림', kind: 'error' });
    expect(a.accuracy).toBe(0.25);
  });
  it('allocation snapshots of the day records are shown with the rule behind each choice', () => {
    const alloc = { mode: 'allocation', reason: null, recomputePolicy: 'once', settingsVersion: 2, ranks: { attention_selective: 1 }, elementScores: { attention_selective: { value: 0.4, type: 'rate', ranked: true } },
      chosen: [{ id: 'dictation', slot: 1, minutes: 5, gain: 0.12, rule: 'allocation' }, { id: 'song_word', slot: 2, minutes: 5, gain: null, rule: 'min_exposure' }] };
    const r = buildReport({ records: [flow({ data: { allocation: alloc, preference: { chosen: 'dictation' } } })], settings: null, now: NOW });
    expect(r.allocation.days[0]).toMatchObject({ day: '2026-11-20', mode: 'allocation', preferenceChosen: 'dictation' });
    expect(r.allocation.days[0].chosen.map((c) => [c.name, c.rule])).toEqual([['받아 말하기', 'allocation'], ['노래 속 단어 찾기', 'min_exposure']]);
    expect(r.summary.prescription.activities).toEqual(expect.arrayContaining([{ name: '받아 말하기', count: 1 }]));
  });
});

describe('paired-activity comparison', () => {
  const pairRecords = () => [
    session({ id: 'L', activityId: 'listening_in_noise', data: { units: [unit('a:1', ['COR'], null), unit('a:2', ['OMI'], null), unit('a:3', ['OMI'], null), unit('a:4', ['COR'], null)] } }),
    session({ id: 'R', activityId: 'recall_answer', data: { units: [unit('a:1', ['COR'], null), unit('a:2', ['COR'], null), unit('a:3', ['COR'], null), unit('a:4', ['WRG'], null)] } }),
  ];
  it('the two default pairs come from the config; with data on both sides tags sit left / right and the largest gap is highlighted', () => {
    expect(pairsOf(null).pairs.map((p) => [p.left, p.right])).toEqual([['cheongbaek_flags', 'instruction_key'], ['listening_in_noise', 'recall_answer']]);
    const r = buildReport({ records: pairRecords(), settings: null, now: NOW });
    const p = r.pairs.pairs.find((x) => x.id === 'noise-recall');
    expect(p.bothHaveData).toBe(true);
    expect(p.left.accuracy).toBe(0.5); expect(p.right.accuracy).toBe(0.75); expect(p.accuracyGap).toBe(-0.25);
    expect(p.largestGapTag).toBe('OMI');
    expect(p.tagRows.find((t) => t.tag === 'OMI')).toMatchObject({ leftRatio: 0.5, rightRatio: 0, highlight: true });
    expect(p.tagRows.find((t) => t.tag === 'WRG').highlight).toBe(true); // 0.25 gap >= the provisional 0.15
    expect(r.pairs.gapProvisional).toBe(true); expect(r.pairs.gapNote).toMatch(/임시 기본값/);
    expect(r.pairs.pairs.find((x) => x.id === 'cheongbaek-instruction').emptyText).toBe('자료 없음'); // no data on either side
  });
  it('the designer settings can replace the pair list and the gap threshold (no longer provisional)', () => {
    const settings = { ...preset, report: { pairs: [{ id: 'mine', label: '내 짝', left: 'listening_in_noise', right: 'recall_answer' }], gapThreshold: 0.3 } };
    const r = buildReport({ records: pairRecords(), settings, now: NOW });
    expect(r.pairs.pairs.map((p) => p.id)).toEqual(['mine']); expect(r.pairs.gapProvisional).toBe(false); expect(r.pairs.gapThreshold).toBe(0.3);
    expect(r.pairs.pairs[0].tagRows.find((t) => t.tag === 'WRG').highlight).toBe(false); // 0.25 < 0.3
    expect(r.pairs.pairs[0].tagRows.find((t) => t.tag === 'OMI').highlight).toBe(true);
  });
});

describe('privacy and purity', () => {
  it('no loginId and no audio anywhere in the model; only the participant code', () => {
    const rec = session({ loginId: 'secret.name', data: { audio: 'BASE64', loginId: 'secret.name' } });
    const text = JSON.stringify(buildReport({ records: [rec, flow()], settings: preset, now: NOW }));
    expect(text).not.toMatch(/loginId|secret\.name|BASE64|audio/i);
    expect(text).toContain('S-0001');
  });
  it('the module reads no storage and calls no network; `now` is required', () => {
    const src = readFileSync('src/report/buildReport.js', 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|\bfetch\s*\(|Date\.now\(|new Date\(\)/);
    expect(() => buildReport({ records: [] })).toThrow(/now/);
  });
});

describe('section 9 uses the page-away / unload / input-method fields (records without them keep working)', () => {
  const withEvents = (id, raw, extra = {}) => session({ id, activityId: 'recall_answer', data: { eventLog: 'v1', raw, ...extra } });
  it('counts away events with their lengths, never-returned absences, unload markers, input fallbacks and reasoned interruptions', () => {
    const recs = [
      withEvents('A', [{ type: 'pageAway', reason: 'hidden', awayMs: 4000, returned: true, trialId: 't0' }, { type: 'pageAway', reason: 'blur', awayMs: 1000, returned: true, trialId: 't1' }, { type: 'pageAway', reason: 'hidden', awayMs: null, returned: false, trialId: 't2' }, { type: 'unload', trialId: 't2' },
        { type: 'inputMethod', mode: 'keyboard', fallback: true, reason: 'on_device_unavailable', setting: 'auto', trialId: null }]),
      withEvents('B', [{ type: 'inputMethod', mode: 'speech', fallback: false, trialId: null }], { status: 'interrupted', interruptedReason: 'tab_closed_or_crashed' }),
      flow({ data: { status: 'interrupted', interruptedReason: 'tab_closed_or_crashed' } }),
    ];
    const d = buildReport({ records: recs, settings: preset, now: NOW }).dataQuality;
    expect(d.pageAway).toEqual({ events: 3, totalMs: 5000, maxMs: 4000, neverReturned: 1 });
    expect(d).toMatchObject({ unloadMarkers: 1, inputFallbacks: 1, sessionsWithInputFallback: 1, interruptedWithReason: 2, legacySessions: 0 });
    const missing = d.missing.join(' ');
    expect(missing).toMatch(/닫힘 표시/); expect(missing).toMatch(/기기·브라우저/);
    expect(missing).not.toMatch(/길이가 기록되지 않았어요|따로 기록되지 않았어요/); // the two gaps that the new events close
  });
  it('old records without the fields: counted as legacy, zero events, and the old limits are still listed', () => {
    const d = buildReport({ records: [session({ id: 'O', activityId: 'recall_answer', data: { raw: [] } })], settings: preset, now: NOW }).dataQuality;
    expect(d.legacySessions).toBe(1); expect(d.pageAway).toEqual({ events: 0, totalMs: 0, maxMs: null, neverReturned: 0 });
    expect(d.missing.join(' ')).toMatch(/길이가 기록되지 않았어요/); expect(d.missing.join(' ')).toMatch(/따로 기록되지 않았어요/);
  });
});
