// CSV text for the counselor's export (B2a). PURE. Only the participant CODE appears (never a login id). Excel-friendly: BOM + CRLF.
import { foldRecords } from '../flow/resume.js';

const cell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // spreadsheet formula guard
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows) => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

const scoreCell = (s) => (s?.status === 'ok' ? Math.round(s.value * 100) / 100 : (s?.status === 'unset' ? '가중치 미설정' : '자료 없음'));

/** Scores per window from a report model (src/report/buildReport.js). `basis` = a short text saying which settings version was used. */
export function scoresCsv(model, { basis = '' } = {}) {
  const rows = [['참가자 코드', '기간', '시작일', '끝일', '세션 수', '구분', '이름', '점수', '설정 버전', '제외 반영 건수']];
  for (const w of model.progress.windows) {
    for (const e of Object.values(w.elements ?? {})) rows.push([model.userId, w.label, w.from.slice(0, 10), w.to.slice(0, 10), w.sessions, '요소', e.name, scoreCell(e), basis, model.corrections?.count ?? 0]);
    for (const a of Object.values(w.activities ?? {})) rows.push([model.userId, w.label, w.from.slice(0, 10), w.to.slice(0, 10), w.sessions, '활동', a.name, scoreCell(a), basis, model.corrections?.count ?? 0]);
  }
  return toCsv(rows);
}

/** One row per stored unit of the session records: raw data (tags, reaction time, attributes). `excluded` = ids left out of the report. */
export function rawCsv(records, { range = null, excludedRecordIds = [], nameOf = (id) => id } = {}) {
  const skip = new Set(excludedRecordIds);
  const rows = [['참가자 코드', '기록 번호', '세션 번호', '활동', '기록 시각(UTC)', '모드', '리포트에서 제외', '단위', '태그', '반응시간(ms)', '측정값', '속성']];
  for (const r of foldRecords(records)) {
    if (r.kind !== 'session') continue;
    if (range && (r.recordedAt < range.from || r.recordedAt > range.to)) continue;
    for (const u of r.data?.units ?? []) {
      rows.push([r.userId, r.id, r.sessionId ?? '', nameOf(r.activityId), r.recordedAt, r.mode ?? 'regular', skip.has(r.id) ? '예' : '', u.id, (u.tags ?? []).join('+'),
        u.measures?.rt_ms ?? '', JSON.stringify(u.measures ?? {}), JSON.stringify(u.attrs ?? {})]);
    }
  }
  return toCsv(rows);
}
