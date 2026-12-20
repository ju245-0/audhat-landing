// Draws the report model (src/report/buildReport.js). No calculation here: every number comes from the model.
import { h } from '../ui/dom.js';

const pct = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}%`);
const num = (v, unit = '') => (v === null || v === undefined ? '-' : `${v}${unit}`);
const scoreText = (s) => (s?.status === 'ok' ? String(Math.round(s.value)) : (s?.status === 'unset' ? '가중치 미설정' : '자료 없음'));
const table = (head, rows, cls = '') => h('table', { class: `report-table ${cls}`.trim() },
  h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map((r) => h('tr', { class: r.cls ?? '' }, r.cells.map((c, i) => h('td', { 'data-label': head[i] ?? '' }, c))))));

export function createReportScreens({ frame }) {
  function section(model, key, ...content) { return h('section', { class: `report-section report-${key}` }, h('h3', {}, model.sectionTitles[key]), ...content); }

  function summary(m) {
    const s = m.summary;
    const sit = s.situation;
    return section(m, 'summary',
      h('p', { class: 'report-notice', role: 'note' }, m.notice),
      h('div', { class: 'summary-card card-situation' }, h('h4', {}, '상황'), sit.empty ? h('p', { class: 'empty' }, sit.emptyText) : h('p', {}, `${sit.userId ?? ''} · 세션 ${sit.sessions}개(완료 ${sit.completedSessions}개) · 기록이 있는 날 ${sit.daysWithRecords}일 (${sit.firstDay} ~ ${sit.lastDay})`)),
      h('div', { class: 'summary-card card-progress' }, h('h4', {}, `경과${s.progress.windowLabel ? ` (${s.progress.windowLabel})` : ''}`),
      s.progress.empty ? h('p', { class: 'empty' }, s.progress.emptyText) : h('p', {}, s.progress.elements.map((e) => `${e.name} ${e.status === 'ok' ? Math.round(e.value) : '-'}`).join(' · '))),
      h('div', { class: 'summary-card card-assessment' }, h('h4', {}, '평가(자료로만)'),
      s.assessment.unsetNote ? h('p', { class: 'note' }, s.assessment.unsetNote) : h('p', {}, `낮은 쪽: ${s.assessment.lowestElements.map((e) => `${e.name} ${Math.round(e.value)}`).join(', ') || '-'} · 높은 쪽: ${s.assessment.highestElements.map((e) => `${e.name} ${Math.round(e.value)}`).join(', ') || '-'}`),
      h('p', {}, `자주 나온 오류 태그: ${s.assessment.mostFrequentErrors.map((e) => `${e.activity} ${e.label} ${e.count}회`).join(' · ') || '-'} · 무효 시행 ${s.assessment.invalidTrials}개 · 중단된 세션 ${s.assessment.abortedSessions}개`)),
      h('div', { class: 'summary-card card-prescription' }, h('h4', {}, '지금까지 배정한 활동'),
      s.prescription.empty ? h('p', { class: 'empty' }, s.prescription.emptyText) : h('p', {}, `${s.prescription.assignedDays}일 · ${s.prescription.activities.map((a) => `${a.name} ${a.count}회`).join(' · ')}`)));
  }

  function progress(m) {
    return section(m, 'progress', h('p', { class: 'note' }, m.progress.note),
      ...m.progress.windows.map((w) => h('div', { class: `window window-${w.key}` }, h('h4', {}, `${w.label} (${w.from.slice(0, 10)} ~ ${w.to.slice(0, 10)}, 세션 ${w.sessions}개)`),
        w.empty ? h('p', { class: 'empty' }, w.emptyText) : [
          table(['요소', '점수(정확도형)'], Object.values(w.elements).map((e) => ({ cells: [e.name, scoreText(e)] })), 'elements'),
          table(['활동', '활동 점수'], Object.values(w.activities).map((a) => ({ cells: [a.name, scoreText(a)] })), 'activities')])));
  }

  function dataQuality(m) {
    const d = m.dataQuality;
    return section(m, 'dataQuality',
      table(['항목', '값'], [
        { cells: ['세션 수', d.sessions] }, { cells: ['무효 시행', d.invalidTrials] }, { cells: ['오류가 난 활동', d.activitiesWithErrors.map((a) => a.name).join(', ') || '없음'] },
        { cells: ['중단·일부 저장 세션', d.abortedSessions] }, { cells: ['강제 저장', d.forcedSaves] }, { cells: ['음성 입력이 있었던 세션', d.speech.sessionsWithSpeech] },
        { cells: ['음성 인식 오류', d.speech.recognitionErrors] }, { cells: ['음성과 키보드가 섞인 세션(음성에서 키보드로 바뀐 것으로 보임)', d.speech.sessionsMixedInput] },
        { cells: ['창 이탈 사건', d.focusLossEvents] }, { cells: ['다시 시작(방해) 사건', d.interruptions] }, { cells: ["하루 세션 '중단됨'", d.interruptedDaySessions] },
        { cells: ['창을 벗어난 사건(보이지 않게 됨·포커스 잃음)', `${d.pageAway.events}회${d.pageAway.totalMs ? `, 합계 ${Math.round(d.pageAway.totalMs / 1000)}초, 가장 긴 ${Math.round(d.pageAway.maxMs / 1000)}초` : ''}${d.pageAway.neverReturned ? `, 돌아오지 않음 ${d.pageAway.neverReturned}회` : ''}`] },
        { cells: ['닫힘 표시(기록된 경우만)', d.unloadMarkers] }, { cells: ['음성 인식 → 키보드로 바꾼 세션', d.sessionsWithInputFallback] }, { cells: ['사유가 붙은 중단(탭 닫힘 또는 비정상 종료)', d.interruptedWithReason] }]),
      h('h4', {}, '이 리포트가 알 수 없는 것'), h('ul', { class: 'placeholders' }, d.missing.map((t) => h('li', {}, t))));
  }

  function reactionTime(m) {
    const r = m.reactionTime;
    return section(m, 'reactionTime', h('p', { class: 'note' }, r.note),
      r.empty ? h('p', { class: 'empty' }, r.emptyText) : [
        table(['활동', '시행 수', '평균(ms)', '중앙값(ms)', 'SD(ms)', '변동계수', '범위(ms)', '비고'], r.activities.filter((a) => a.n > 0).map((a) => ({ cells: [a.name, a.n, num(a.mean), num(a.median), num(a.sd), num(a.cv), `${a.min}~${a.max}`, a.approx ? '근사값' : ''] })), 'rt'),
        ...r.activities.filter((a) => a.n > 0).map((a) => h('details', { class: 'rt-dist' }, h('summary', {}, `${a.name} 분포${a.approx ? ' (근사값)' : ''}`),
          table(['구간(ms)', '시행 수'], a.bins.map((b) => ({ cells: [b.to === null ? `${b.from} 이상` : `${b.from} ~ ${b.to}`, b.count] }))))),
        h('p', { class: 'note' }, r.approxNote)]);
  }

  function errorTypes(m) {
    return section(m, 'errorTypes', m.errorTypes.length === 0 ? h('p', { class: 'empty' }, m.noData) : m.errorTypes.map((a) => h('div', { class: 'etype' }, h('h4', {}, `${a.name} (유효 시행 ${a.units}개, 정확도 ${pct(a.accuracy)})`),
      table(['태그', '뜻', '종류', '건수', '비율'], a.tags.map((t) => ({ cells: [t.tag, t.label, { correct: '맞음', error: '오류', aux: '보조' }[t.kind], t.count, pct(t.ratio)] })), 'tags'))));
  }

  function allocation(m) {
    const a = m.allocation;
    const exp = (d) => d.exposure.map((x) => `${x.name} 목표 ${pct(x.target)} / 실제 ${x.actual === null ? '-' : pct(x.actual)}${x.suppliers === null ? '' : ` (공급 활동 ${x.suppliers}개)`}`).join(' · ') || '-';
    return section(m, 'allocation', a.empty ? h('p', { class: 'empty' }, a.emptyText) : table(['날짜', '방식', '배정 활동(규칙)', '고른 활동', '요소 노출: 목표 / 실제'], a.days.map((d) => ({ cells: [d.day, `${d.mode ?? '-'}${d.reason ? ` / ${d.reason}` : ''}`, d.chosen.map((c) => `${c.slot}. ${c.name}(${c.rule ?? '-'})`).join(' · ') || '-', d.preferenceChosen ?? '-', exp(d)] })), 'allocation'));
  }

  function basis(m) {
    const b = m.basis;
    return section(m, 'basis',
      h('p', {}, b.noSettings ? '설계자 설정 없이 내장 기본값으로 계산했어요.' : `지금 쓰는 설정: 버전 ${b.settingsInForce.version ?? '-'}${b.settingsInForce.note ? ` · ${b.settingsInForce.note}` : ''}`),
      b.usesExample ? h('p', { class: 'example-note', role: 'status' }, `${b.exampleNote} (${b.exampleActivities.map((a) => a.name).join(', ')})`) : null,
      table(['기록 당시 설정', '세션 수'], b.recordSettings.map((s) => ({ cells: [s.version === null ? '표시 없음' : `${s.ownerType} 버전 ${s.version}${s.source === 'cache' ? '(저장된 사본)' : ''}`, s.sessions] })), 'settings-used'),
      b.mixedVersions ? h('p', { class: 'note' }, '기록이 서로 다른 설정 버전에서 만들어졌어요. 점수는 모두 지금 쓰는 설정으로 다시 계산한 값이에요.') : null,
      h('p', { class: 'note' }, b.rescoring.note), h('p', {}, `다시 만든 태그가 달라진 세션 ${b.rescoring.sessionsWithChangedTags}개(단위 ${b.rescoring.changedUnits}개) · 원자료가 없어 다시 만들 수 없는 세션 ${b.rescoring.sessionsNotRetaggable}개`));
  }

  function activityNotes(m) {
    return section(m, 'activityNotes', m.activityNotes.length === 0 ? h('p', { class: 'empty' }, m.noData) : h('ul', { class: 'list' }, m.activityNotes.map((n) => h('li', { class: 'card' }, h('strong', {}, `${n.name} `), `세션 ${n.sessions}개 · ${n.notes.join(' · ') || '특이사항 없음'}`))));
  }

  function pairs(m) {
    return section(m, 'pairs', m.pairs.gapNote ? h('p', { class: 'note' }, `${m.pairs.gapNote} (${Math.round(m.pairs.gapThreshold * 100)}%p)`) : h('p', { class: 'note' }, `격차 기준 ${Math.round(m.pairs.gapThreshold * 100)}%p`),
      ...m.pairs.pairs.map((p) => h('div', { class: 'pair', 'data-pair': p.id }, h('h4', {}, p.label),
        !p.bothHaveData ? h('p', { class: 'empty' }, `${p.emptyText} (두 활동 모두 기록이 있어야 비교해요)`) : [
          table(['', p.left.name, p.right.name], [{ cells: ['유효 시행', p.left.units, p.right.units] }, { cells: ['정확도', pct(p.left.accuracy), pct(p.right.accuracy)] }, { cells: ['활동 점수', scoreText(p.left.score), scoreText(p.right.score)] }], 'pair-scores'),
          table(['태그', `${p.left.name} 비율`, `${p.right.name} 비율`, '격차'], p.tagRows.map((t) => ({ cls: t.highlight ? 'highlight' : '', cells: [`${t.tag} ${t.label}`, `${pct(t.leftRatio)} (${t.leftCount})`, `${pct(t.rightRatio)} (${t.rightCount})`, `${Math.round(t.gap * 100)}%p${t.highlight ? ' ◀ 큼' : ''}`] })), 'pair-tags')])));
  }

  /** @param {{model, range, onRange(range|null), back()}} o */
  function show({ model, range, onRange, back, extra = null }) {
    const from = h('input', { type: 'date', class: 'report-from', 'aria-label': '시작일', value: range?.fromDate ?? '' });
    const to = h('input', { type: 'date', class: 'report-to', 'aria-label': '끝일', value: range?.toDate ?? '' });
    frame(
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'),
      h('h2', {}, `${model.userId ?? ''} 리포트`),
      extra,
      h('div', { class: 'report-range' }, h('label', {}, '직접 고른 기간 ', from, ' ~ ', to),
        h('button', { type: 'button', class: 'report-apply', onclick: () => onRange(from.value && to.value ? { fromDate: from.value, toDate: to.value } : null) }, '적용'),
        h('button', { type: 'button', class: 'report-clear', onclick: () => onRange(null) }, '기간 지우기')),
      summary(model), progress(model), dataQuality(model), reactionTime(model), errorTypes(model), allocation(model), basis(model), activityNotes(model), pairs(model),
      h('p', { class: 'report-notice report-notice-end', role: 'note' }, model.notice));
  }
  return { show };
}
