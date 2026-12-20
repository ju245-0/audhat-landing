// Counselor report model (Phase R1). PURE: no storage, no fetch, no DOM, no clock (the caller passes `now`).
//   buildReport({ records, settings, range, now, ... }) -> a plain JSON-serializable model; the screens only draw it.
// Rules: scores are NEVER stored: every number here is computed now from the raw records + the given settings document (the version in force).
// Scoring code is reused (retagRecord, evaluateWithSettings, aggregateOverTime), never copied. Processing-speed (ms) stays apart from the ratio scores;
// element rankings use accuracy (rate) values only. No audio, no loginId: only the participant code (record.userId) appears.
import texts from '../config/reportTexts.json';
import defaults from '../config/reportDefaults.json';
import { ACTIVITY_NAMES, APPROX_TIME_ACTIVITIES, TAG_DICTIONARY, elementName } from '../designer/dictionary.js';
import { MAIN_ELEMENT_IDS } from '../designer/allocation.js';
import { elementType } from '../designer/allocationInputs.js';
import { EXAMPLE_NOTE, evaluateWithSettings } from '../designer/evaluate.js';
import { hasExample } from '../designer/example.js';
import { retagRecord } from '../designer/retag.js';
import { PERIOD_PRESETS, STATUS, aggregateOverTime, isExcluded, parseTag, resolvePeriod } from '../scoring_v3/index.js';
import { foldRecords } from '../flow/resume.js';

export const REPORT_VERSION = 1;
const OFFSET_MIN = 540; // days are cut in Korea time (same as the counselor screens)
const CORRECT_CODES = new Set(['HIT', 'COR', 'CRJ']);
const round = (v, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const nameOf = (id) => ACTIVITY_NAMES[id] ?? id;
const dayOf = (iso) => new Date(Date.parse(iso) + OFFSET_MIN * 60000).toISOString().slice(0, 10);
const regular = (r) => (r.mode ?? 'regular') === 'regular';
export const isCompleted = (r) => r.kind === 'session' && !r.partial && !(r.data?.status && r.data.status !== 'completed');
export const tagLabel = (tag) => texts.tagLabels[tag] ?? texts.tagLabels[parseTag(tag).code] ?? tag;

// ---------------------------------------------------------------- numbers
export function describeTimes(values, bins = defaults.rtBinsMs) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0, mean: null, median: null, sd: null, cv: null, min: null, max: null, bins: [] };
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  const sd = v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (v.length - 1)) : null; // sample SD
  const median = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  const edges = [...bins, Infinity];
  return {
    n: v.length, mean: round(mean, 1), median: round(median, 1), sd: round(sd, 1), cv: sd === null || mean === 0 ? null : round(sd / mean, 3), min: v[0], max: v[v.length - 1],
    bins: bins.map((from, i) => ({ from, to: edges[i + 1] === Infinity ? null : edges[i + 1], count: v.filter((x) => x >= from && x < edges[i + 1]).length })),
  };
}

// ---------------------------------------------------------------- per-session evaluation
export function evaluateSession(record, settings) {
  let retag;
  try { retag = retagRecord(record, settings); } catch { retag = { units: record.data?.units ?? [], canRetag: false, changedCount: 0 }; }
  const units = retag.units ?? [];
  const counted = units.filter((u) => !isExcluded(u));
  let ev = null;
  try { ev = evaluateWithSettings(settings, record.activityId, units); } catch { ev = null; }
  return { record, units, counted, ev, retag };
}

export function elementResults(settings, s) {
  const out = {};
  for (const e of MAIN_ELEMENT_IDS) {
    const res = s.ev?.elements?.[e];
    const rate = res?.status === STATUS.OK && elementType(settings, s.record.activityId, e, s.ev.values) === 'rate'; // accuracy type only
    out[e] = rate ? { status: STATUS.OK, value: res.value } : { status: STATUS.UNSET, value: null };
  }
  return out;
}

const scoreView = (r) => (r && r.status === STATUS.OK && Number.isFinite(r.value) ? { status: 'ok', value: round(r.value, 2) } : { status: r?.status === STATUS.UNSET ? 'unset' : 'none', value: null });

// ---------------------------------------------------------------- section 8: progress
function buildProgress(evals, anchorIso, range) {
  const specs = [['1d', PERIOD_PRESETS.day], ['2d', PERIOD_PRESETS.twoDays], ['1w', PERIOD_PRESETS.week]];
  if (range) specs.push(['custom', { kind: 'custom', from: range.from, to: range.to }]);
  const results = evals.filter((s) => isCompleted(s.record) && s.ev).map((s) => ({ activityId: s.record.activityId, sessionId: s.record.sessionId ?? s.record.id, recordedAt: s.record.recordedAt, result: { indicators: {}, elements: s.elementRes, activityScore: s.ev.activityScore } }));
  return specs.map(([key, spec]) => {
    const p = resolvePeriod(spec, anchorIso, { utcOffsetMinutes: OFFSET_MIN });
    const agg = aggregateOverTime(results, { period: p });
    const elements = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, { name: elementName(e), ...scoreView(agg.elements[e]) }]));
    const activities = Object.fromEntries(Object.entries(agg.activityScores).map(([a, r]) => [a, { name: nameOf(a), ...scoreView(r) }]));
    return { key, label: texts.windowLabels[key], from: p.from, to: p.to, sessions: agg.sessions, empty: agg.sessions === 0, emptyText: texts.noData, elements, activities };
  });
}

// ---------------------------------------------------------------- section 10: reaction time
function buildReactionTime(evals) {
  const per = new Map();
  for (const s of evals) {
    const a = s.record.activityId;
    if (!per.has(a)) per.set(a, []);
    for (const u of s.counted) { const rt = u.measures?.rt_ms; if (Number.isFinite(rt)) per.get(a).push(rt); }
  }
  const activities = [...per.entries()].map(([a, v]) => ({ activityId: a, name: nameOf(a), approx: APPROX_TIME_ACTIVITIES.includes(a), ...describeTimes(v) })).sort((x, y) => (x.activityId < y.activityId ? -1 : 1));
  const exact = activities.filter((x) => !x.approx).flatMap((x) => per.get(x.activityId));
  return { note: '반응 시간은 비율 점수와 따로 보여요. 요소 순위에는 쓰이지 않아요.', approxNote: texts.approxNote, activities, overallExact: describeTimes(exact), empty: activities.every((x) => x.n === 0), emptyText: texts.noData };
}

// ---------------------------------------------------------------- section 11: error types
function buildErrorTypes(evals) {
  const by = new Map();
  for (const s of evals) { if (!by.has(s.record.activityId)) by.set(s.record.activityId, []); by.get(s.record.activityId).push(...s.counted); }
  return [...by.entries()].map(([a, units]) => {
    const counts = {};
    for (const u of units) for (const t of u.tags) counts[t] = (counts[t] ?? 0) + 1;
    const dict = TAG_DICTIONARY[a];
    const tags = Object.entries(counts).map(([tag, n]) => ({ tag, label: tagLabel(tag), kind: dict?.correct.includes(tag) ? 'correct' : (dict?.aux.includes(tag) ? 'aux' : 'error'), count: n, ratio: round(n / units.length) })).sort((x, y) => y.count - x.count || (x.tag < y.tag ? -1 : 1));
    const correct = units.filter((u) => u.tags.some((t) => CORRECT_CODES.has(parseTag(t).code))).length;
    return { activityId: a, name: nameOf(a), units: units.length, correct, accuracy: units.length ? round(correct / units.length) : null, tags };
  }).sort((x, y) => (x.activityId < y.activityId ? -1 : 1));
}

// ---------------------------------------------------------------- sections 9 and 6: data quality, activity notes
const rawOf = (r) => (Array.isArray(r.data?.raw) ? r.data.raw : []);
export function sessionFacts(s) {
  const raw = rawOf(s.record);
  const answers = raw.filter((x) => x.type === 'answer');
  const speech = answers.filter((x) => x.inputMode === 'speech');
  const keyboard = answers.filter((x) => x.inputMode === 'keyboard');
  return {
    invalidUnits: s.units.filter((u) => u.invalid && !u.practice).length,
    aborted: Boolean(s.record.partial) || (s.record.data?.status && s.record.data.status !== 'completed') || false,
    errorOccurred: Boolean(s.record.data?.errorOccurred), abortForced: Boolean(s.record.data?.abortForced),
    skips: raw.filter((x) => x.type === 'skipped').length, interruptions: raw.filter((x) => x.type === 'interruption').length, focusLosses: raw.filter((x) => x.type === 'focusLoss').length,
    speechAnswers: speech.length, speechErrors: speech.filter((x) => x.error?.code).length, keyboardAnswers: keyboard.length,
    mixedInput: speech.length > 0 && keyboard.length > 0, hasAnswers: answers.length > 0,
    // page-away / unload / input-method events (records written since eventLog v1; older records simply have none of them)
    eventLog: s.record.data?.eventLog ?? null,
    pageAways: raw.filter((x) => x.type === 'pageAway').length, awayMs: raw.filter((x) => x.type === 'pageAway' && Number.isFinite(x.awayMs)).map((x) => x.awayMs),
    awayNeverBack: raw.filter((x) => x.type === 'pageAway' && x.returned === false).length, unloadMarks: raw.filter((x) => x.type === 'unload').length,
    inputFallbacks: raw.filter((x) => x.type === 'inputMethod' && x.fallback === true).length, recoveredInterrupted: s.record.data?.interruptedReason ? 1 : 0,
  };
}
function buildDataQuality(evals, flows) {
  const facts = evals.map((s) => ({ a: s.record.activityId, f: sessionFacts(s) }));
  const sum = (key) => facts.reduce((n, x) => n + (x.f[key] ? Number(x.f[key]) : 0), 0);
  const errorActivities = [...new Set(facts.filter((x) => x.f.errorOccurred).map((x) => x.a))];
  const interruptedDays = flows.filter((r) => r.data?.status === 'interrupted').length;
  const speechSessions = facts.filter((x) => x.f.speechAnswers > 0).length;
  const awayAll = facts.flatMap((x) => x.f.awayMs);
  const legacySessions = facts.filter((x) => x.f.eventLog === null).length;
  const interruptedByReason = flows.filter((r) => r.data?.interruptedReason).length + sum('recoveredInterrupted');
  return {
    sessions: evals.length, invalidTrials: sum('invalidUnits'), activitiesWithErrors: errorActivities.map((a) => ({ activityId: a, name: nameOf(a) })),
    abortedSessions: facts.filter((x) => x.f.aborted).length, forcedSaves: facts.filter((x) => x.f.abortForced).length,
    speech: { sessionsWithSpeech: speechSessions, recognitionErrors: sum('speechErrors'), sessionsMixedInput: facts.filter((x) => x.f.mixedInput).length, keyboardAnswers: sum('keyboardAnswers') },
    focusLossEvents: sum('focusLosses'), interruptions: sum('interruptions'), interruptedDaySessions: interruptedDays,
    pageAway: { events: sum('pageAways'), totalMs: awayAll.reduce((a, b) => a + b, 0), maxMs: awayAll.length ? Math.max(...awayAll) : null, neverReturned: sum('awayNeverBack') },
    unloadMarkers: sum('unloadMarks'), inputFallbacks: sum('inputFallbacks'), sessionsWithInputFallback: facts.filter((x) => x.f.inputFallbacks > 0).length, interruptedWithReason: interruptedByReason, legacySessions,
    missing: [texts.missing.tabClose, ...(legacySessions > 0 ? [texts.missing.sttFallback, texts.missing.focusDuration] : []), texts.missing.device],
  };
}
function buildActivityNotes(evals) {
  const by = new Map();
  for (const s of evals) { if (!by.has(s.record.activityId)) by.set(s.record.activityId, []); by.get(s.record.activityId).push(sessionFacts(s)); }
  return [...by.entries()].map(([a, fs]) => {
    const sum = (k) => fs.reduce((n, f) => n + Number(f[k] || 0), 0);
    const notes = [];
    const aborted = fs.filter((f) => f.aborted).length;
    if (aborted) notes.push(`중단·일부 저장 ${aborted}회`);
    if (sum('errorOccurred')) notes.push(`오류 ${sum('errorOccurred')}회`);
    if (sum('skips')) notes.push(`건너뜀 ${sum('skips')}회`);
    if (sum('interruptions')) notes.push(`다시 시작 ${sum('interruptions')}회`);
    if (sum('focusLosses')) notes.push(`창 이탈 ${sum('focusLosses')}회`);
    if (sum('pageAways')) notes.push(`창을 벗어남 ${sum('pageAways')}회(합계 ${Math.round(fs.reduce((n, f) => n + f.awayMs.reduce((a, b) => a + b, 0), 0) / 1000)}초)`);
    if (sum('inputFallbacks')) notes.push('음성 인식에서 키보드로 바뀜');
    if (sum('speechErrors')) notes.push(`음성 인식 오류 ${sum('speechErrors')}회`);
    const mixed = fs.filter((f) => f.mixedInput).length;
    if (mixed) notes.push(`음성과 키보드가 섞인 세션 ${mixed}회(음성 인식에서 키보드로 바뀐 것으로 보임)`);
    return { activityId: a, name: nameOf(a), sessions: fs.length, aborted, errors: sum('errorOccurred'), skips: sum('skips'), interruptions: sum('interruptions'), focusLosses: sum('focusLosses'), speechErrors: sum('speechErrors'), mixedInputSessions: mixed, notes };
  }).sort((x, y) => (x.activityId < y.activityId ? -1 : 1));
}

// ---------------------------------------------------------------- section 14: allocation
function buildAllocation(flows) {
  const days = flows.filter((r) => r.data?.allocation).map((r) => {
    const a = r.data.allocation;
    return { day: r.data.day ?? dayOf(r.data.startedAt ?? r.recordedAt), mode: a.mode ?? null, reason: a.reason ?? null, recomputePolicy: a.recomputePolicy ?? null,
      chosen: (a.chosen ?? []).map((c) => ({ activityId: c.id, name: nameOf(c.id), slot: c.slot, minutes: c.minutes ?? null, rule: c.rule ?? null, gain: round(c.gain, 4) })),
      exposure: Object.keys(a.targetShares ?? {}).map((e) => ({ element: e, name: elementName(e), target: round(a.targetShares[e], 3), actual: a.actualShares ? round(a.actualShares[e], 3) : null, suppliers: a.suppliers?.[e] ?? null })),
      ranks: a.ranks ?? {}, elementScores: Object.fromEntries(Object.entries(a.elementScores ?? {}).map(([e, v]) => [e, { name: elementName(e), value: round(v?.value, 3), type: v?.type ?? null, ranked: Boolean(v?.ranked) }])),
      minExposureUnmet: (a.minExposure?.unmet ?? []).map((u) => u.id ?? u), settingsVersion: a.settingsVersion ?? null, algorithmVersion: a.algorithmVersion ?? null,
      preferenceChosen: r.data.preference?.chosen ?? null };
  }).sort((x, y) => (x.day < y.day ? -1 : 1));
  return { days, empty: days.length === 0, emptyText: texts.noData };
}

// ---------------------------------------------------------------- section 15: basis
function buildBasis(evals, settings) {
  const used = new Map();
  for (const s of evals) {
    const u = s.record.settingsUsed ?? null;
    const key = u ? `${u.ownerType}|${u.ownerId ?? ''}|${u.version ?? ''}|${u.source ?? ''}` : 'unknown';
    if (!used.has(key)) used.set(key, { ownerType: u?.ownerType ?? null, ownerId: u?.ownerId ?? null, version: u?.version ?? null, source: u?.source ?? null, sessions: 0 });
    used.get(key).sessions += 1;
  }
  const acts = [...new Set(evals.map((s) => s.record.activityId))];
  const exampleActivities = acts.filter((a) => hasExample(settings, a, 'any')).map((a) => ({ activityId: a, name: nameOf(a) }));
  const rescored = evals.filter((s) => s.retag.canRetag && s.retag.changedCount > 0);
  return {
    settingsInForce: settings ? { version: settings.settingsVersion ?? null, savedAt: settings.savedAt ?? null, note: settings.note ?? '' } : null, noSettings: !settings,
    recordSettings: [...used.values()], mixedVersions: used.size > 1,
    usesExample: exampleActivities.length > 0, exampleNote: exampleActivities.length ? EXAMPLE_NOTE : null, exampleActivities,
    rescoring: { sessionsRetagged: evals.filter((s) => s.retag.canRetag).length, sessionsWithChangedTags: rescored.length, changedUnits: rescored.reduce((n, s) => n + s.retag.changedCount, 0), sessionsNotRetaggable: evals.filter((s) => !s.retag.canRetag).length,
      note: '점수는 저장하지 않고 원자료와 지금 쓰는 설정으로 그때그때 다시 계산해요. "태그가 바뀐 세션"은 기록 당시 태그와 지금 기준으로 다시 만든 태그가 다른 세션이에요.' },
  };
}

// ---------------------------------------------------------------- section 5: pairs
export function pairsOf(settings) {
  const list = Array.isArray(settings?.report?.pairs) && settings.report.pairs.length ? settings.report.pairs : defaults.pairs;
  const custom = list !== defaults.pairs;
  const gap = typeof settings?.report?.gapThreshold === 'number' ? settings.report.gapThreshold : defaults.gapThreshold;
  const provisional = typeof settings?.report?.gapThreshold !== 'number';
  return { pairs: list.filter((p) => p?.left && p?.right).map((p, i) => ({ id: p.id ?? `pair-${i + 1}`, label: p.label ?? `${nameOf(p.left)} - ${nameOf(p.right)}`, left: p.left, right: p.right })), gapThreshold: gap, gapProvisional: provisional, fromSettings: custom };
}
function buildPairs(settings, errorTypes, progressWindow) {
  const { pairs, gapThreshold, gapProvisional } = pairsOf(settings);
  const find = (a) => errorTypes.find((e) => e.activityId === a) ?? null;
  const sideOf = (a) => {
    const et = find(a);
    return { activityId: a, name: nameOf(a), hasData: Boolean(et), units: et?.units ?? 0, accuracy: et?.accuracy ?? null, score: progressWindow?.activities?.[a] ?? { status: 'none', value: null }, tags: et?.tags ?? [] };
  };
  return {
    gapThreshold, gapProvisional, gapNote: gapProvisional ? texts.provisionalGapNote : null,
    pairs: pairs.map((p) => {
      const left = sideOf(p.left); const right = sideOf(p.right);
      const all = [...new Set([...left.tags.map((t) => t.tag), ...right.tags.map((t) => t.tag)])];
      const rows = all.map((tag) => {
        const l = left.tags.find((t) => t.tag === tag); const r = right.tags.find((t) => t.tag === tag);
        const gap = round(Math.abs((l?.ratio ?? 0) - (r?.ratio ?? 0)));
        return { tag, label: tagLabel(tag), leftRatio: l?.ratio ?? 0, rightRatio: r?.ratio ?? 0, leftCount: l?.count ?? 0, rightCount: r?.count ?? 0, gap, highlight: false };
      }).sort((x, y) => y.gap - x.gap);
      const bothHaveData = left.hasData && right.hasData;
      const top = rows.filter((x) => x.gap >= gapThreshold);
      if (bothHaveData) for (const x of top) x.highlight = true;
      return { id: p.id, label: p.label, left, right, bothHaveData, emptyText: bothHaveData ? null : texts.noData, accuracyGap: bothHaveData && left.accuracy !== null && right.accuracy !== null ? round(left.accuracy - right.accuracy) : null, tagRows: bothHaveData ? rows : [], largestGapTag: bothHaveData && rows[0] ? rows[0].tag : null };
    }),
  };
}

// ---------------------------------------------------------------- section 7: one-page summary
function buildSummary({ userId, evals, flows, progress, errorTypes, dataQuality, allocation, range }) {
  const days = [...new Set(evals.map((s) => dayOf(s.record.recordedAt)))].sort();
  const completed = evals.filter((s) => isCompleted(s.record)).length;
  const week = progress.find((w) => w.key === '1w'); const custom = progress.find((w) => w.key === 'custom');
  const win = custom && !custom.empty ? custom : week;
  const ranked = win ? Object.entries(win.elements).filter(([, v]) => v.status === 'ok').sort((a, b) => a[1].value - b[1].value) : [];
  const mostErrors = errorTypes.flatMap((a) => a.tags.filter((t) => t.kind === 'error').map((t) => ({ activity: a.name, tag: t.tag, label: t.label, count: t.count, ratio: t.ratio }))).sort((x, y) => y.count - x.count).slice(0, 3);
  const counts = new Map();
  for (const d of allocation.days) for (const c of d.chosen) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
  return {
    situation: { userId, from: range?.from ?? null, to: range?.to ?? null, sessions: evals.length, completedSessions: completed, daysWithRecords: days.length, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null, empty: evals.length === 0, emptyText: texts.noData },
    progress: { windowLabel: win?.label ?? null, empty: !win || win.empty, emptyText: texts.noData, elements: win ? Object.entries(win.elements).map(([e, v]) => ({ element: e, name: v.name, status: v.status, value: v.value })) : [] },
    assessment: { // data only: which values are lowest / highest among accuracy-type element scores, and the most frequent error tags
      lowestElements: ranked.slice(0, 2).map(([e, v]) => ({ element: e, name: v.name, value: v.value })), highestElements: ranked.slice(-2).reverse().map(([e, v]) => ({ element: e, name: v.name, value: v.value })),
      mostFrequentErrors: mostErrors, invalidTrials: dataQuality.invalidTrials, abortedSessions: dataQuality.abortedSessions, unsetNote: ranked.length === 0 ? '요소 점수를 계산할 수 없어요(가중치·연결표 미설정이거나 자료 없음).' : null,
    },
    prescription: { // what has been assigned so far (data only, not a recommendation)
      assignedDays: allocation.days.length, activities: [...counts.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count), empty: allocation.empty, emptyText: texts.noData,
    },
  };
}

// ---------------------------------------------------------------- the report
/**
 * @param {object} o
 * @param {Array} o.records   stored records of ONE participant (sessions and day records); other modes are ignored
 * @param {object|null} o.settings  the designer settings document in force (null = the built-in config)
 * @param {{from: string, to: string}|null} [o.range]  optional custom range (ISO); records outside are left out of everything
 * @param {string} o.now  ISO instant the windows end at (the caller's clock; no clock is read here)
 * @param {Array<string>} [o.excludedRecordIds]  session record ids a counselor marked "left out" (B2a). They are dropped from every number; the stored records are untouched.
 */
export function buildReport({ records = [], settings = null, range = null, now, userId = null, excludedRecordIds = [] } = {}) {
  if (typeof now !== 'string' || Number.isNaN(Date.parse(now))) throw new TypeError('buildReport: now must be an ISO date-time string');
  const inRange = (r) => !range || (r.recordedAt >= range.from && r.recordedAt <= range.to);
  const mine = foldRecords(records).filter((r) => regular(r) && inRange(r)); // a continued day is one day; superseded (continued) sessions are left out
  const skip = new Set(excludedRecordIds);
  const corrected = mine.filter((r) => r.kind === 'session' && skip.has(r.id)).map((r) => r.id);
  const sessions = mine.filter((r) => r.kind === 'session' && !skip.has(r.id));
  const flows = mine.filter((r) => r.kind === 'flow');
  const evals = sessions.map((r) => { const s = evaluateSession(r, settings); s.elementRes = elementResults(settings, s); return s; });
  const anchor = range?.to ?? now;
  const progress = buildProgress(evals, anchor, range);
  const reactionTime = buildReactionTime(evals);
  const errorTypes = buildErrorTypes(evals);
  const dataQuality = buildDataQuality(evals, flows);
  const allocation = buildAllocation(flows);
  const basis = buildBasis(evals, settings);
  const activityNotes = buildActivityNotes(evals);
  const week = progress.find((w) => w.key === 'custom') ?? progress.find((w) => w.key === '1w');
  const pairs = buildPairs(settings, errorTypes, week);
  const uid = userId ?? mine[0]?.userId ?? null;
  const summary = buildSummary({ userId: uid, evals, flows, progress, errorTypes, dataQuality, allocation, range });
  return {
    version: REPORT_VERSION, userId: uid, range: range ?? null, now, corrections: { count: corrected.length, recordIds: corrected }, notice: texts.notice, sectionTitles: texts.sections, noData: texts.noData,
    summary, progress: { windows: progress, note: '요소 점수는 정확도(비율)형만 보여요. 반응 시간은 아래 따로 있어요.' }, dataQuality, reactionTime, errorTypes, allocation, basis, activityNotes, pairs,
  };
}
