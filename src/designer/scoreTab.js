// 활동 점수 탭의 순수 모델. 점수 식과 태그 묶음은 코드(scoring_v3/activityScore.js, 사전 dictionary.js)와 같다: 정답 태그(맞음, 한 가중치 공유) / 오류 태그(태그마다) /
// 보조 태그(점수에 영향 없음). 이 탭의 계산은 초안의 표 칸만 보고(임시 데모 가중치로 넘어가지 않음), 칸이 비면 "가중치 미설정"이다. 칸 값은 기존 표(activityScoreWeights)의 칸 그대로이고, 여기서는 읽기·계산만 한다. 이 탭에서 0은 "감점 최대"라서 1/0 토글을 쓰지 않는다.
import { TAG_DICTIONARY, scoreRows } from './dictionary.js';
import { scoreActivityUnits } from './evaluate.js';
import { sampleUnits } from './sample.js';
import { getTable } from './model.js';

/** 태그 뜻: docs/activity_specs.md 의 태그 사전(코드 주석 기준) 그대로. */
export const TAG_MEANING = Object.freeze({
  COR: '맞게 반응', HIT: '목표에 시간 안에 맞게 반응', CRJ: '눌러선 안 되는 곳에서 누르지 않음(올바른 기각)',
  OMI: '해야 할 반응이 없음(누락)', WRG: '틀린 반응(틀린 키·틀린 답)', COM: '하지 말아야 할 반응을 함', LAT: '맞았지만 늦음(창 밖)',
  'ANT:PREP': '너무 일찍 누름(자극 시작 전)', 'ANT:POST': '너무 일찍 누름(자극 시작 후 150ms 이전)', NRS: '응답 자체가 없음', SWF: '규칙 전환 실패', RMF: '규칙 유지 실패',
  FLG: '깃발 색 틀림', DIR: '방향 틀림', FLD: '깃발 색·방향 둘 다 틀림', ORD: '순서 틀림', SHT: '지시한 횟수/키보다 적게 누름', INS: '지시한 횟수보다 많이 누름',
  MUL: '같은 대상에서 두 번째 이후 입력', ADI: '어느 판정 창에도 속하지 않는 입력', INP: '입력 오타일 가능성이 있는 오답', CRY: '앞 지시의 반응이 다음 지시 창으로 넘어온 입력',
});
export const BAND_LABEL = Object.freeze({ correct: '만점 기준', full: '감점 없음(맞음과 같음)', partial: '부분 감점', zero: '감점 최대(0)', unset: '미정', invalid: '가중치 오류(맞음보다 큼)' });

const cellsOf = (settings, act) => getTable(settings, 'activityScoreWeights').cells[act] ?? {};
const bandOf = (value, correct) => {
  if (value === null || value === undefined) return 'unset';
  if (typeof correct === 'number' && correct > 0 && value > correct) return 'invalid';
  if (value === 0) return 'zero';
  if (typeof correct === 'number' && value === correct) return 'full';
  return 'partial';
};

/** The groups of one activity, as the scoring reads them: 정답 / 오류 (with each tag's current band) / 보조. */
export function scoreTabView(settings, act) {
  const d = TAG_DICTIONARY[act]; const cells = cellsOf(settings, act); const correct = cells.correct ?? null;
  return {
    act, correct: { tags: d.correct, value: correct, label: '정답 태그', note: '모두 같은 가중치 한 칸을 써요. 이 값이 만점 기준이에요.' },
    errors: { label: '오류 태그', rows: d.errors.map((tag) => ({ tag, meaning: TAG_MEANING[tag] ?? '', value: cells[tag] ?? null, band: bandOf(cells[tag] ?? null, correct) })) },
    aux: { label: '보조 태그', tags: d.aux.map((tag) => ({ tag, meaning: TAG_MEANING[tag] ?? '' })), note: '점수에 영향이 없어요. 칸이 없어요.' },
    bands: ['full', 'partial', 'zero', 'unset', 'invalid'].map((b) => ({ band: b, label: BAND_LABEL[b], tags: d.errors.filter((t) => bandOf(cells[t] ?? null, correct) === b) })).filter((g) => g.tags.length),
  };
}

const unitOf = (tags) => [{ id: 'combo', tags, measures: {}, attrs: { trialId: 'combo' } }];
const textOf = (r) => (r.status === 'ok' ? `${Math.round(r.value * 10) / 10}점 (감점 ${Math.round(r.deduction * 1000) / 1000})`
  : ({ unset: '가중치 미설정', invalid: '가중치 오류', insufficient: '자료 부족' })[r.status] ?? r.status);
/**
 * 태그 조합마다 "이 시행 하나만 있다면" 활동 점수: 맞음 / 오류 태그 하나씩 / 오류 태그 둘이 겹친 경우(감점은 합산 [잠정]). Pure; nothing is stored.
 */
export function combinationRows(settings, act) {
  const d = TAG_DICTIONARY[act]; const run = (tags) => scoreActivityUnits(unitOf(tags), act, { designer: settings, useProvisional: false });
  const row = (kind, tags) => ({ kind, tags, label: tags.join(' + '), result: run(tags), text: textOf(run(tags)) });
  const singles = d.errors.map((t) => row('single', [t]));
  const pairs = []; for (let i = 0; i < d.errors.length; i += 1) for (let j = i + 1; j < d.errors.length; j += 1) pairs.push(row('pair', [d.errors[i], d.errors[j]]));
  return { correct: row('correct', [d.correct[0]]), singles, pairs };
}

/** The activity score of the built-in example data (10 synthetic units: seven correct, three with an error tag). */
export function exampleScore(settings, act) {
  const units = sampleUnits(act); const result = scoreActivityUnits(units, act, { designer: settings, useProvisional: false });
  return { n: units.length, tags: units.map((u) => u.tags.join('+')), result, text: result.status === 'ok' ? `${Math.round(result.value * 10) / 10}점` : textOf(result) };
}
export { scoreRows };
