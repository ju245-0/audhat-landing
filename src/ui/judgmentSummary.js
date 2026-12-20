// Check-mode judgment panel helpers (step 9): plain-Korean text for one trial. Pure functions (no DOM), so they are easy to test.
// The tag glosses are only reading aids for the tester ("임시 풀이"); the tags themselves are the data and are not changed here.
import { KEY_NAMES } from './keyImages.js';

/** Key name with its meaning: pad keys show the colour / arrow or the shape, e.g. "파랑 위(▲)", "세모(△)", "네모(□)". */
const MEANING = { bu: '▲', bd: '▼', wu: '▲', wd: '▼', t: '△', s: '□', o: '○', x: '✕' };
export const keyLabel = (key) => {
  const name = KEY_NAMES[key] ?? String(key);
  return MEANING[key] ? `${name}(${MEANING[key]})` : name;
};

export const TAG_GLOSS = Object.freeze({
  HIT: '맞음', COR: '맞음', CRJ: '맞음(거절)', OMI: '빠짐(놓침)', WRG: '틀림', COM: '잘못 누름·더함', LAT: '늦음', ANT: '너무 빠름(예기)', NRS: '무응답',
  SWF: '전환 실패', FLG: '깃발 오류', DIR: '방향 오류', FLD: '깃발·방향 오류', NEG: '부정 오류', ORD: '순서 오류', SHT: '적게 누름', INS: '많이 누름', RMF: '규칙 유지 실패',
  MUL: '중복 누름(보조)', ADI: '추가 입력(보조)', INP: '입력 실수 후보(보조)', CRY: '이월(보조)',
});
export const tagGloss = (tag) => { const [code, sub] = String(tag).split(':'); return `${tag}=${TAG_GLOSS[code] ?? '?'}${sub ? `(${sub})` : ''}`; };

const STIMULUS_KEYS = ['dsl', 'cue', 'scriptId', 'packId', 'targetWord', 'sentenceId', 'questionId', 'storyId', 'responseForm', 'surfaceForm', 'correctKey', 'expected'];
const KEY_VALUED = new Set(['pressed', 'correctKey', 'expected', 'expectedKey', 'key']);

/** attrs as readable "name: value" parts (key ids become key labels); long text is not cut, the panel wraps it. */
export function attrsText(attrs = {}) {
  return Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${KEY_VALUED.has(k) && typeof v === 'string' ? keyLabel(v) : (typeof v === 'object' ? JSON.stringify(v) : v)}`).join(' · ');
}

/**
 * ONE plain sentence for a trial: what was presented, which keys were pressed (with the time after the first sound), the tags with a gloss, the reaction time.
 * info = { trialId, units, presses, onsets, answer? }
 */
export function trialSummary({ trialId, units, presses = [], onsets = [], answer = null }) {
  const first = onsets.length ? Math.min(...onsets) : null;
  const stimulus = (() => {
    for (const u of units) { const a = u.attrs ?? {}; const parts = STIMULUS_KEYS.filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== '' && typeof a[k] !== 'object').slice(0, 2).map((k) => `${a[k]}`); if (parts.length) return parts.join(' / '); }
    return '-';
  })();
  const MAX_KEYS = 8; const MAX_UNITS = 6; // a block-style trial (many units / presses) stays one readable line
  const shown = presses.slice(0, MAX_KEYS);
  const keys = presses.length === 0 ? '누른 키 없음'
    : `누른 키 ${shown.map((p) => `${keyLabel(p.key)}${first === null ? '' : ` +${Math.max(0, Math.round(p.timeStamp - first))}ms`}`).join(', ')}${presses.length > MAX_KEYS ? ` … 외 ${presses.length - MAX_KEYS}개` : ''}`;
  const countsOf = () => { const c = new Map(); for (const u of units) for (const t of u.tags ?? []) c.set(t, (c.get(t) ?? 0) + 1); return [...c].map(([t, n]) => `${tagGloss(t)} ${n}개`).join(', '); };
  const tags = units.length > MAX_UNITS ? [`단위 ${units.length}개: ${countsOf()}`] : units.map((u) => `${(u.tags ?? []).map(tagGloss).join(' + ')}${u.invalid ? ' (무효)' : ''}`);
  const allRts = units.map((u) => u.measures?.rt_ms).filter((v) => typeof v === 'number');
  const rts = (units.length > MAX_UNITS ? allRts.slice(0, 3) : allRts).map((v) => `${Math.round(v)}ms`);
  const said = answer ? ` · 입력(${answer.inputMode === 'speech' ? '음성' : '키보드'}): ${answer.text === '' ? '(없음)' : answer.text}` : '';
  return `문제 ${trialId} · 자극: ${stimulus} · ${keys}${said} · 판정: ${tags.length ? tags.join(' ; ') : '단위 없음'} · 반응시간: ${rts.length ? rts.join(', ') : '-'}${units.length > MAX_UNITS && allRts.length > 3 ? ' …' : ''}`;
}
