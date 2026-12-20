// 가중치 현황 (counselor, READ-ONLY): what the settings version used for the selected participant says. PURE: no DOM, no storage, no fetch.
// Nothing here edits a setting; the counselor only reads the weights, the element links, the key windows and the report settings of one version.
import { ACTIVITY_IDS, ACTIVITY_NAMES, CORRECT_ROW, ELEMENT_LIST, scoreRows } from '../../designer/dictionary.js';
import { hasExample } from '../../designer/example.js';
import { THRESHOLD_CATALOG, THRESHOLD_KINDS, overridesOf } from '../../designer/thresholds.js';
import { reportSettingsOf } from '../../designer/reportSettings.js';
import flags from '../../config/activityScoreFlags.json';
import demoWeights from '../../config/activityScoreWeights.demo.json';

export const NO_DOCUMENT_NOTE = '이 버전에는 설정 문서가 없어 내장 기본값을 써요. 내장 기본값의 가중치는 모두 미설정이에요.';
export const READ_ONLY_NOTE = '상담가 화면에서는 보기만 해요. 값은 설계자 화면에서만 바꿀 수 있어요.';
export const CELL_TEXT = Object.freeze({ unset: '미정', zero: '0', value: null });

/** One cell as text: blank = 미정 (not 0), 0 = 0, a number = the number. */
export const cellText = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '미정');
const hasCells = (w) => Boolean(w) && (typeof w.correct === 'number' || Object.values(w.errors ?? {}).some((v) => typeof v === 'number'));

/**
 * @param {object|null} doc settings document of the version used for this screen (null = the built-in config)
 * @param {{active?:string, selected?:string, session?:string|null}} labels short Korean labels of the three versions
 */
export function weightsStatus(doc, labels = {}) {
  const provisionalFlag = flags.useProvisionalActivityScoreWeights === true;
  const scoreWeights = ACTIVITY_IDS.map((a) => {
    const w = doc?.activityScoreWeights?.[a];
    const designer = hasCells(w);
    const source = designer ? 'designer' : (provisionalFlag ? 'provisional' : 'unset');
    const rows = scoreRows(a).map((tag) => {
      const own = tag === CORRECT_ROW ? w?.correct : w?.errors?.[tag];
      const value = designer ? (typeof own === 'number' ? own : null) : (source === 'provisional' ? (demoWeights.tagWeights[tag] ?? 0) : null);
      return { tag, label: tag === CORRECT_ROW ? '맞음(공통)' : tag, value, text: cellText(value) };
    });
    const example = designer && hasExample(doc, a, 'score');
    return { activityId: a, name: ACTIVITY_NAMES[a] ?? a, source, rows, example, provisional: source === 'provisional' };
  });
  const elements = ELEMENT_LIST.map((e) => {
    const links = ACTIVITY_IDS.map((a) => ({ activityId: a, name: ACTIVITY_NAMES[a], value: doc?.activityElementLinks?.[a]?.[e.id] ?? null })).map((l) => ({ ...l, text: cellText(l.value) }));
    return { id: e.id, name: e.name, shortName: e.shortName, links, linkedCount: links.filter((l) => typeof l.value === 'number' && l.value > 0).length };
  });
  const windows = THRESHOLD_CATALOG.map((t) => {
    const o = overridesOf(doc, t.activityId)?.[t.path];
    const overridden = typeof o === 'number';
    return { activityId: t.activityId, name: ACTIVITY_NAMES[t.activityId] ?? t.activityId, label: t.label, unit: t.unit, kind: t.kind, kindLabel: THRESHOLD_KINDS[t.kind], kindShort: t.kind === 'judgment' ? '판정 기준' : '진행 설정', default: t.default, value: overridden ? o : t.default, overridden,
      valueText: (typeof (overridden ? o : t.default) === 'number') ? `${overridden ? o : t.default} ${t.unit}` : '내장 기본값(채점 설정)' };
  });
  const report = reportSettingsOf(doc);
  const exampleActivities = scoreWeights.filter((s) => s.example || s.provisional).map((s) => s.activityId);
  return {
    hasDocument: Boolean(doc), versions: [
      { key: 'active', title: '지금 사용 중', label: labels.active ?? '-' },
      { key: 'selected', title: '이 화면의 점수 계산에 쓴 설정', label: labels.selected ?? '-' },
      { key: 'session', title: '선택한 세션이 기록될 때 적용된 설정', label: labels.session ?? '기록에 적혀 있지 않아요' },
    ],
    scoreWeights, elements, windows, report, exampleActivities, anyExample: exampleActivities.length > 0,
  };
}
