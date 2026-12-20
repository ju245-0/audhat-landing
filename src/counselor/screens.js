// Counselor screens (read-only). Plain DOM, Korean. All data comes from src/counselor/data.js (the only module that reads records);
// nothing here writes, edits or deletes a record. Legacy screens that cannot be computed yet are shown as labeled placeholders.
import { MODE_LABEL_KO } from '../modes/modes.js';
import { PERIOD_PRESETS } from '../scoring_v3/index.js';
import { h } from '../ui/dom.js';
import {
  STATUS_KO, activityScoreExampleNote, activityScoreText, dailyCounts, flowRows, inPeriod, keyName, memoList, memosText, participationSummary, participationText,
  periodRange, sessionRows, settingsLines, tagCounts, tagCountsByActivity, trialDetails,
} from './data.js';
import { buildReport } from '../report/buildReport.js';
import { createReportScreens } from '../report/screens.js';

const PERIODS = [['day', '1일', PERIOD_PRESETS.day], ['twoDays', '2일', PERIOD_PRESETS.twoDays], ['week', '1주', PERIOD_PRESETS.week]];
export const PLACEHOLDER = '가중치 미설정';
/** What the legacy counselor screens showed that cannot be computed yet (shown as labeled placeholders; listed in the report). */
export const PLACEHOLDERS = [
  ['지표·요소(청각 요소 6개) 점수와 추이', PLACEHOLDER],
  ['활동 점수의 기간별 추이 그래프', PLACEHOLDER],
  ['세션 개요 카드(정확도·반응시간 지표 등 활동별 지표)', '준비 중'],
  ['블록별 수행', '준비 중'],
  ['오류 · 난이도 분석', '준비 중'],
  ['데이터 품질 요약', '준비 중'],
  ['수행 특성 요약', '준비 중'],
  ['전체 탭(계획·선호 선택·주간 요약)', '준비 중'],
];

const pct = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}%`);
const tagText = (tags) => Object.entries(tags).map(([t, n]) => `${t} ${n}`).join(' · ') || '-';
const timeOf = (iso) => (iso ?? '').replace('T', ' ').slice(0, 16);

/**
 * @param {object} o
 * @param {Function} o.frame        puts content on the screen (the app's frame)
 * @param {object} o.data           createCounselorData(storage)
 * @param {(id) => string} o.nameOf activity id -> Korean name
 * @param {Function} o.download     (text) => void   saves a JSON text as a file
 * @param {Function} o.copyText     (text) => Promise  puts text on the clipboard
 * @param {() => string} o.now      ISO time (the anchor of the periods)
 * @param {boolean} [o.useProvisional]
 */
export function createCounselorScreens({ frame, data, nameOf, download, copyText, now = () => new Date().toISOString(), useProvisional, getSettings = () => null }) {
  const reportScreens = createReportScreens({ frame });
  const state = { includeAll: false, period: 'week', custom: { from: '', to: '' } };
  const modes = () => (state.includeAll ? ['regular', 'test', 'demo', 'check'] : ['regular']);
  const modeTag = (mode) => (mode === 'regular' ? null : h('span', { class: 'mode-label' }, `[${MODE_LABEL_KO[mode]}]`));

  // ---------------------------------------------------------------- list of participants
  async function showList() {
    const people = await data.participants(modes());
    frame(
      h('h2', {}, '상담가 화면'),
      h('p', { class: 'note' }, '이 브라우저에 저장된 기록만 보여 줘요. 보기만 할 수 있고 고치거나 지울 수 없어요.'),
      h('label', { class: 'toggle' }, h('input', { type: 'checkbox', class: 'toggle-modes', checked: state.includeAll, onchange: (e) => { state.includeAll = e.target.checked; showList(); } }), ' 테스트·시연·점검 기록도 포함 (모드 표시가 붙어요)'),
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'memo-list-open', onclick: showMemos }, '점검 메모 모음'),
        h('button', { type: 'button', class: 'export-all', onclick: () => exportNow(null) }, '전체 기록 내보내기')),
      people.length === 0 ? h('p', { class: 'empty' }, '표시할 참가자 기록이 아직 없어요.') : h('ul', { class: 'list participants' }, people.map((p) => h('li', { class: 'card participant' },
        h('span', {}, h('strong', {}, p.userId), ` · 세션 ${p.sessions}개 · 마지막 ${timeOf(p.lastAt)} `, ...p.modes.filter((m) => m !== 'regular').map((m) => modeTag(m))),
        h('button', { type: 'button', class: 'participant-open', 'data-user': p.userId, onclick: () => showOverview(p.userId) }, '열기')))));
  }

  async function exportNow(userId) {
    download(await data.exportText({ userId, includeModes: modes() }));
  }

  // ---------------------------------------------------------------- one participant: period, sessions per day, counts
  async function showOverview(userId) {
    const all = await data.recordsOf(userId, modes());
    const range = state.period === 'custom' && state.custom.from && state.custom.to
      ? periodRange({ kind: 'custom', from: state.custom.from, to: state.custom.to }, now(), data.offsetMinutes)
      : periodRange((PERIODS.find((p) => p[0] === state.period) ?? PERIODS[2])[2], now(), data.offsetMinutes);
    const records = inPeriod(all, range);
    const sessions = sessionRows(records, data.offsetMinutes);
    const flows = flowRows(records, data.offsetMinutes);
    const summary = participationSummary(all, new Date(Date.parse(now()) + data.offsetMinutes * 60000).toISOString().slice(0, 10));
    const byId = new Map(records.map((r) => [r.id, r]));
    const days = [...new Set([...sessions.map((s) => s.day), ...flows.map((f) => f.day)])].sort();

    const periodButtons = PERIODS.map(([key, label]) => h('button', { type: 'button', class: `period period-${key}`, 'aria-pressed': String(state.period === key), onclick: () => { state.period = key; showOverview(userId); } }, label));
    const from = h('input', { type: 'date', class: 'custom-from', value: state.custom.from });
    const to = h('input', { type: 'date', class: 'custom-to', value: state.custom.to });

    frame(
      h('button', { type: 'button', class: 'back link', onclick: showList }, '← 참가자 목록'),
      h('h2', {}, `${userId}`),
      h('div', { class: 'periods' }, ...periodButtons, h('button', { type: 'button', class: 'period period-custom', 'aria-pressed': String(state.period === 'custom'), onclick: () => { state.period = 'custom'; state.custom = { from: from.value, to: to.value }; showOverview(userId); } }, '직접 입력'), from, ' ~ ', to),
      h('p', { class: 'note' }, `기간: ${range.from.slice(0, 10)} ~ ${range.to.slice(0, 10)} (한국 시간 기준 하루)`),
      h('div', { class: 'cards summary' },
        h('p', { class: 'summary-sessions' }, `기간 안 세션 ${sessions.length}개 (완료 ${sessions.filter((s) => s.status === 'completed').length}개)`),
        h('p', { class: 'summary-streak' }, `연속 참여 ${summary.streak}일째 · 오늘 완료 활동 ${summary.todayCompleted}개`),
        h('p', { class: 'summary-week', title: '이번 주 참여' }, `최근 7일: ${summary.week.map((d) => (d.participated ? '●' : '○')).join(' ')}`)),
      h('div', { class: 'small-row' }, h('button', { type: 'button', class: 'open-report', onclick: () => showReport(userId) }, '리포트 보기'), h('button', { type: 'button', class: 'export-one', onclick: () => exportNow(userId) }, '이 참가자 기록 내보내기')),
      days.length === 0 ? h('p', { class: 'empty' }, '이 기간에는 기록이 없어요.') : days.map((day) => {
        const daySessions = sessions.filter((s) => s.day === day);
        const dayFlows = flows.filter((f) => f.day === day);
        return h('section', { class: 'day' },
          h('h3', {}, day),
          ...dayFlows.map((f) => h('div', { class: 'flow' },
            h('p', { class: 'flow-plan' }, `활동 순서: ${f.plan.map((p) => `${p.name ?? nameOf(p.activityId)}(${STATUS_KO[p.status] ?? p.status})`).join(' → ')} · 하루 세션 ${STATUS_KO[f.status] ?? f.status}`, ' ', modeTag(f.mode)),
            f.dailyEvaluation !== null ? h('p', { class: 'daily-eval' }, `오늘의 활동 평가: ${f.dailyEvaluation || '(빈 평가)'}`) : null)),
          h('ul', { class: 'list' }, daySessions.map((s) => h('li', { class: 'card session-row', 'data-id': s.id },
            h('span', {}, `${timeOf(s.recordedAt).slice(11)} · ${nameOf(s.activityId)} `, modeTag(s.mode), ` · ${STATUS_KO[s.status] ?? s.status} · 시행 ${s.completedTrials}개 · 참여도 ${participationText(s.participation)} · 점수 ${activityScoreText(byId.get(s.id), { useProvisional })}${activityScoreExampleNote(byId.get(s.id), { useProvisional })}`),
            h('button', { type: 'button', class: 'open-record', onclick: () => showDetail(s.id, () => showOverview(userId)) }, '상세')))));
      }),
      h('h3', {}, '활동별 태그 건수 (유효 시행)'),
      tagTable(tagCountsByActivity(records), nameOf),
      h('h3', {}, '날짜별 정반응 비율 (가중치 없이 센 값)'),
      dailyTable(dailyCounts(records, data.offsetMinutes), nameOf),
      h('h3', {}, '아직 보여 줄 수 없는 것'),
      h('ul', { class: 'placeholders' }, PLACEHOLDERS.map(([label, text]) => h('li', {}, `${label}: `, h('em', {}, text)))));
  }

  // ---------------------------------------------------------------- the report (Phase R1): built by src/report/buildReport.js from the raw records + the settings in force
  async function showReport(userId, picked = null) {
    const records = await data.recordsOf(userId, ['regular']);
    const range = picked ? periodRange({ kind: 'custom', from: picked.fromDate, to: picked.toDate }, now(), data.offsetMinutes) : null;
    const model = buildReport({ records, settings: getSettings(), range: range ? { from: range.from, to: range.to } : null, now: now(), userId });
    reportScreens.show({ model, range: picked, onRange: (r) => showReport(userId, r), back: () => showOverview(userId) });
  }

  const tagTable = (rows, nameOfFn) => (rows.length === 0 ? h('p', { class: 'empty' }, '-') : h('table', { class: 'tag-table' },
    h('thead', {}, h('tr', {}, ['활동', '세션', '유효 시행', '정반응 비율', '태그별 건수'].map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, nameOfFn(r.activityId)), h('td', {}, r.sessions), h('td', {}, r.units), h('td', {}, pct(r.ratio)), h('td', {}, tagText(r.tags)))))));
  const dailyTable = (rows, nameOfFn) => (rows.length === 0 ? h('p', { class: 'empty' }, '-') : h('table', { class: 'daily-table' },
    h('thead', {}, h('tr', {}, ['날짜', '활동', '세션', '유효 시행', '정반응 비율'].map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, r.day), h('td', {}, nameOfFn(r.activityId)), h('td', {}, r.sessions), h('td', {}, r.units), h('td', {}, pct(r.ratio)))))));

  // ---------------------------------------------------------------- one record in detail
  async function showDetail(recordId, back) {
    const record = await data.recordById(recordId);
    if (!record) { frame(h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'), h('p', { class: 'empty' }, '기록을 찾을 수 없어요.')); return; }
    const d = record.data ?? {};
    const trials = trialDetails(record);
    const counts = tagCounts([record]);
    frame(
      h('button', { type: 'button', class: 'back link', onclick: back }, '← 돌아가기'),
      h('h2', {}, `${nameOf(record.activityId)} 기록`),
      h('ul', { class: 'facts' },
        h('li', {}, `참가자: ${record.userId} `, modeTag(record.mode ?? 'regular')),
        h('li', {}, `시각: ${timeOf(record.recordedAt)} (UTC)`),
        h('li', {}, `상태: ${STATUS_KO[d.status] ?? d.status ?? '-'} · 완료한 시행 ${record.completedTrials ?? 0}개${record.partial ? ' (일부만 저장)' : ''}`),
        d.errorOccurred ? h('li', { class: 'error-fact' }, '오류가 났어요. 아래 오류 내용을 보세요.') : null,
        d.abortForced ? h('li', {}, '중단이 시간 안에 끝나지 않아 강제로 저장됐어요.') : null,
        h('li', {}, `음원 세트: ${record.stimulusSetVersion ?? '-'} · 세션 ${record.sessionId ?? '-'}`),
        d.flow ? h('li', {}, `하루 세션 ${d.flow.dailySessionId} 의 ${d.flow.order}번째 활동`) : null,
        h('li', {}, `참여도 평가: ${participationText(d.evaluation?.participation ?? null)}`),
        h('li', { class: 'score' }, `활동 점수: ${activityScoreText(record, { useProvisional })}${activityScoreExampleNote(record, { useProvisional })}`)),
      h('h3', {}, '태그 건수'), h('p', { class: 'tag-line' }, tagText(counts)),
      d.errorOccurred ? h('details', { class: 'error-box', open: true }, h('summary', {}, '오류 내용'), h('pre', { class: 'wrap' }, String(d.error ?? ''))) : null,
      typeof d.checkNotes === 'string' ? h('div', { class: 'memo' }, h('h3', {}, '점검 모드 메모'), h('p', { class: 'memo-text wrap' }, d.checkNotes.trim() || '(메모 없음)')) : null,
      h('h3', {}, '시행별 기록'),
      trials.length === 0 ? h('p', { class: 'empty' }, '시행 기록이 없어요.') : h('div', { class: 'trials' }, trials.map((t) => trialBlock(t))),
      h('h3', {}, '이 세션에서 쓴 창 값·설정'),
      h('dl', { class: 'settings' }, settingsLines(record).flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: 'wrap' }, v)])),
      h('h3', {}, '환경'), h('p', { class: 'wrap' }, JSON.stringify(d.env ?? {})));
  }

  function trialBlock(t) {
    return h('div', { class: `trial${t.practice ? ' practice' : ''}` },
      h('h4', {}, `${t.trialId}${t.practice ? ' (연습)' : ''}`),
      t.sounds.length ? h('p', { class: 'sounds wrap' }, `소리: ${t.sounds.map((s) => `${s.roleKo}${s.index === null ? '' : ` ${s.index + 1}`} ${s.atMs}ms${s.placeholder ? '(대체음)' : ''}`).join(' · ')}`) : null,
      t.answer ? answerBlock(t.answer) : null,
      h('p', { class: 'presses wrap' }, `누른 키: ${t.presses.length ? t.presses.map((p) => `${p.name}${p.atMs === null ? '' : ` ${p.atMs}ms`}`).join(' · ') : '없음'}`),
      t.events.length ? h('p', { class: 'events wrap' }, `기타: ${t.events.map((e) => ({ skipped: '건너뜀', interruption: '다시 시작', focusLoss: '창 포커스 잃음' }[e.type] + (e.reason ? `(${e.reason})` : ''))).join(' · ')}`) : null,
      t.retagNote ? h('p', { class: 'note retag-note' }, t.retagNote) : null,
      h('table', { class: 'unit-table' },
        h('thead', {}, h('tr', {}, ['단위', '태그', '반응시간(ms)', '상세'].map((x) => h('th', {}, x)))),
        h('tbody', {}, t.units.map((u) => h('tr', {}, h('td', {}, u.id), h('td', {}, u.tags.join('+') + (u.invalid ? ' (무효)' : '') + (u.changed ? ` (기록 당시: ${u.tagsAtRecording.join('+')})` : '')), h('td', {}, u.rtMs === null ? '-' : Math.round(u.rtMs)), h('td', { class: 'wrap' }, detailText(u.attrs)))))));
  }
  /** Step 7: what was said / typed (TEXT only; no audio exists) and how it was matched. */
  function answerBlock(a) {
    const matchText = a.kind === 'dictation'
      ? `원문: ${a.original} · 단어 일치 ${Math.round(a.wordMatchRate * 100)}% · ${a.errors.length === 0 ? '오류 없음' : a.errors.map((e) => `${{ omission: '빠짐', insertion: '더함', substitution: '바뀜', transposition: '순서 바뀜' }[e.type] ?? e.type}${e.original ? ` ${e.original}` : ''}${e.said ? ` → ${e.said}` : ''}`).join(', ')}`
      : a.match ? `질문: ${a.questionText} · 정답: ${a.expected.join(', ')} · 판정: ${a.match.status}${a.match.errorType ? ` / ${a.match.errorType}` : ''}${a.match.needsReview ? ' (검토 필요)' : ''}` : `질문: ${a.questionText ?? '-'}`;
    return h('div', { class: 'answer' },
      h('p', { class: 'answer-mode wrap' }, `입력 방식: ${a.inputModeKo}${a.engine ? ` · ${a.engine}` : ''}${a.onDevice === true ? ' · 기기 안에서 처리' : ''}${a.submitBy ? ` · 끝낸 방법: ${{ enter: '엔터', button: '버튼', timeout: '시간 초과' }[a.submitBy] ?? a.submitBy}` : ''}`),
      h('p', { class: 'answer-text wrap' }, `전사(인식된/입력한 글): ${a.text === '' ? '(없음)' : a.text}${a.scoredText !== a.text ? ` → 채점에 쓴 글: ${a.scoredText}` : ''}`),
      a.alternatives.length > 1 ? h('p', { class: 'answer-alternatives wrap' }, `다른 후보: ${a.alternatives.slice(1).map((x) => `${x.text}${x.confidence === null ? '' : ` (${x.confidence.toFixed(2)})`}`).join(' / ')}`) : null,
      h('p', { class: 'answer-match wrap' }, matchText),
      a.timingNote ? h('p', { class: 'note' }, '음성 시각은 인식기 지연이 섞인 대략값이에요(정확한 반응시간이 아니에요).') : null,
      a.error ? h('p', { class: 'error-fact' }, `음성 인식 오류: ${a.error}`) : null);
  }
  const detailText = (attrs) => Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : (k === 'pressed' || k === 'correctKey' ? keyName(v) : v)}`).join(' · ');

  // ---------------------------------------------------------------- check memos
  async function showMemos() {
    const records = await data.allRecords(['check']);
    const list = memoList(records);
    const text = memosText(list, nameOf);
    const status = h('span', { class: 'copy-status', role: 'status' }, '');
    frame(
      h('button', { type: 'button', class: 'back link', onclick: showList }, '← 참가자 목록'),
      h('h2', {}, '점검 메모 모음'),
      h('p', { class: 'note' }, '점검 모드에서 사용하며 적은 메모예요. 최근 것이 위에 있어요.'),
      h('div', { class: 'small-row' }, h('button', { type: 'button', class: 'copy-all', disabled: list.length === 0, onclick: async () => { try { await copyText(text); status.textContent = '복사했어요.'; } catch { status.textContent = '복사하지 못했어요. 아래 글을 직접 선택해 복사해 주세요.'; } } }, '모두 복사'), status),
      list.length === 0 ? h('p', { class: 'empty' }, '점검 모드 기록이 아직 없어요.') : h('ul', { class: 'list memos' }, list.map((m) => h('li', { class: 'card memo-row' },
        h('div', {}, h('strong', {}, `${timeOf(m.recordedAt)} · ${nameOf(m.activityId)}`), h('p', { class: 'memo-text wrap' }, m.memo || '(메모 없음)')),
        h('button', { type: 'button', class: 'open-record', onclick: () => showDetail(m.id, showMemos) }, '상세')))));
  }

  return { showList, showOverview, showDetail, showMemos, showReport, state };
}
