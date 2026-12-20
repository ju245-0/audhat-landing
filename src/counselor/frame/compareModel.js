// 상세 > 비교: four comparisons for one participant over the chosen period. PURE: it only regroups numbers the evaluated groups (frame/model.js evaluateGroups) already hold.
// Nothing is scored here. A day / block / order with no number is a null cell ("기록 없음" or "가중치 미설정"), never 0. Groups scored with other settings ("이전 기록") are left out of averages.
import { dayReaction, dayScores } from '../consult/model.js';
import { blockStats } from './model.js';
import { describeTimes } from '../../report/buildReport.js';

const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const r0 = (v) => (Number.isFinite(v) ? Math.round(v) : null);

/** The groups of the period ({ period: 'all' | 'month', month: 'YYYY-MM' }) split into those usable for averages and the ones scored with other settings. */
export function comparePool(egroups, { period = 'all', month = null } = {}) {
  const inPeriod = period === 'month' && month ? egroups.filter((g) => g.day.startsWith(month)) : egroups;
  return { inPeriod, pool: inPeriod.filter((g) => !g.earlier), earlierDays: new Set(inPeriod.filter((g) => g.earlier).map((g) => g.day)).size };
}

/** 활동별: per activity the period average and the selected day, for the score (0-100) and the median reaction time (ms). cell = { value, note } (note: 가중치 미설정 / 기록 없음). */
export function activityComparison(pool, selGroup) {
  const avgS = dayScores(pool).activity; const avgR = dayReaction(pool);
  const sel = selGroup ? dayScores([selGroup]).activity : new Map(); const selR = selGroup ? dayReaction([selGroup]) : new Map();
  const ids = [...new Set([...avgS.keys(), ...avgR.keys(), ...sel.keys(), ...selR.keys()])].sort();
  const avgOf = (m) => { const list = [...(m?.values() ?? [])].filter((r) => r?.status === 'ok' && Number.isFinite(r.value)).map((r) => r.value); return list.length ? { value: mean(list), n: list.length } : null; };
  const cell = (r, empty = '기록 없음') => (r?.status === 'ok' && Number.isFinite(r.value) ? { value: r.value, note: null } : { value: null, note: r?.status === 'unset' ? '가중치 미설정' : empty });
  return ids.map((id) => {
    const a = avgOf(avgS.get(id)); const aUnset = [...(avgS.get(id)?.values() ?? [])].some((r) => r.status === 'unset');
    const ar = avgOf(avgR.get(id)); const day = selGroup?.day;
    return { id, scoreAvg: a ? { value: a.value, note: null, n: a.n } : { value: null, note: aUnset ? '가중치 미설정' : '기록 없음', n: 0 },
      scoreDay: cell(sel.get(id)?.get(day)), rtAvg: ar ? { value: ar.value, note: null, n: ar.n } : { value: null, note: '기록 없음', n: 0 }, rtDay: cell(selR.get(id)?.get(day)) };
  });
}

/** 블록별: { activityId: [{ block, accuracy (0-100, mean over days of the share of right items), rt (mean of the day's mean ms), days }] } for activities that save block numbers. The "score" per block is the right-item share: the activity score is not split by block. */
export function blockComparison(pool) {
  const acc = new Map();
  for (const g of pool) for (const s of g.evals) {
    const b = blockStats(s); if (!b.hasBlocks) continue;
    const id = s.record.activityId;
    for (const r of b.rows) {
      const key = `${id}\u0000${r.block}`; if (!acc.has(key)) acc.set(key, { id, block: r.block, a: new Map(), t: new Map() });
      const e = acc.get(key);
      if (r.accuracy !== null) e.a.set(g.day, [...(e.a.get(g.day) ?? []), r.accuracy * 100]);
      if (r.meanRt !== null) e.t.set(g.day, [...(e.t.get(g.day) ?? []), r.meanRt]);
    }
  }
  const out = {};
  for (const e of acc.values()) {
    const dayMean = (m) => { const v = [...m.values()].map(mean); return v.length ? mean(v) : null; };
    (out[e.id] ??= []).push({ block: e.block, accuracy: r1(dayMean(e.a)), rt: r0(dayMean(e.t)), days: Math.max(e.a.size, e.t.size) });
  }
  for (const rows of Object.values(out)) rows.sort((x, y) => (x.block < y.block ? -1 : 1));
  return out;
}

/** The evaluated sessions of one day with their place in the day: [{ s, order }] (the flow order when every session has one, else 1, 2, 3 by position). */
export function orderedEvals(g) {
  const withOrder = g.evals.every((s) => Number.isFinite(s.record.data?.flow?.order));
  const list = withOrder ? [...g.evals].sort((a, b) => a.record.data.flow.order - b.record.data.flow.order) : g.evals;
  return list.map((s, i) => ({ s, order: withOrder ? s.record.data.flow.order : i + 1 }));
}

/** 순번별: group the activities by their place in the day (1st, 2nd...) and average score (0-100) and median RT over the days that had that place. cells are null when no day had a number. */
export function orderComparison(pool) {
  const by = new Map();
  for (const g of pool) {
    orderedEvals(g).forEach(({ s, order }) => {
      if (!by.has(order)) by.set(order, { order, scores: [], rts: [], unset: 0, days: new Set(), ids: new Set() });
      const e = by.get(order); e.days.add(g.day); e.ids.add(s.record.activityId);
      const sc = s.ev?.activityScore;
      if (sc?.status === 'ok' && Number.isFinite(sc.value)) e.scores.push(sc.value); else if (sc?.status === 'unset') e.unset += 1;
      const rt = describeTimes(s.counted.map((u) => u.measures?.rt_ms)).median; if (Number.isFinite(rt)) e.rts.push(rt);
    });
  }
  return [...by.values()].sort((a, b) => a.order - b.order).map((e) => ({ order: e.order, days: e.days.size, activityIds: [...e.ids], score: r1(mean(e.scores)), scoreN: e.scores.length, unset: e.unset, rt: r0(mean(e.rts)), rtN: e.rts.length }));
}
