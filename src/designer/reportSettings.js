// Report settings of the designer document: settings.report = { pairs: [{ id, label?, left, right }], gapThreshold, minItemCount? }. PURE.
// minItemCount (문항 수 경고 기준) is ADDITIVE: documents saved before it existed have no such key and resolve to the default; nothing is rewritten.
// Versioned together with the rest of the document. While a part is empty the report uses src/config/reportDefaults.json, shown as "임시 기본값".
import defaults from '../config/reportDefaults.json';
import { ACTIVITY_IDS } from './dictionary.js';

export const MAX_PAIRS = 10;
export const DEFAULT_PAIRS = Object.freeze(defaults.pairs.map((p) => Object.freeze({ ...p })));
export const DEFAULT_GAP = defaults.gapThreshold;
export const DEFAULT_MIN_ITEMS = defaults.minItemCount;
export const MIN_ITEMS_RANGE = Object.freeze({ min: 1, max: 200 });

/** Error text for one minItemCount value ('' / null = ok). No clamping: an out-of-range value is an error. */
export function minItemCountError(v) {
  if (v === undefined) return '';
  if (!(typeof v === 'number' && Number.isInteger(v))) return '문항 수 경고 기준은 정수여야 해요(예: 10)';
  if (v < MIN_ITEMS_RANGE.min || v > MIN_ITEMS_RANGE.max) return `문항 수 경고 기준은 ${MIN_ITEMS_RANGE.min}~${MIN_ITEMS_RANGE.max} 사이여야 해요`;
  return '';
}

/** What the report uses, and which parts are still the provisional defaults. */
export function reportSettingsOf(settings) {
  const r = settings?.report ?? {};
  const pairsSet = Array.isArray(r.pairs) && r.pairs.length > 0;
  const gapSet = typeof r.gapThreshold === 'number';
  const minSet = minItemCountError(r.minItemCount) === '' && r.minItemCount !== undefined; // an invalid stored value never leaks into the screens
  return {
    pairs: (pairsSet ? r.pairs : DEFAULT_PAIRS).map((p) => ({ ...p })), pairsProvisional: !pairsSet,
    gapThreshold: gapSet ? r.gapThreshold : DEFAULT_GAP, gapProvisional: !gapSet,
    minItemCount: minSet ? r.minItemCount : DEFAULT_MIN_ITEMS, minItemProvisional: !minSet,
  };
}

/** Errors of a `report` block ([] = ok). */
export function validateReportSettings(r) {
  if (r === undefined) return [];
  if (r === null || typeof r !== 'object' || Array.isArray(r)) return ['report는 { pairs, gapThreshold, minItemCount } 모양이어야 해요'];
  const errors = [];
  for (const k of Object.keys(r)) if (!['pairs', 'gapThreshold', 'minItemCount'].includes(k)) errors.push(`report.${k}: 알 수 없는 항목이에요`);
  if (r.gapThreshold !== undefined && !(typeof r.gapThreshold === 'number' && r.gapThreshold > 0 && r.gapThreshold <= 1)) errors.push('report.gapThreshold: 0보다 크고 1 이하인 숫자여야 해요(예: 0.15 = 15%p)');
  { const e = minItemCountError(r.minItemCount); if (e) errors.push(`report.minItemCount: ${e}`); }
  if (r.pairs !== undefined) {
    if (!Array.isArray(r.pairs)) errors.push('report.pairs는 목록이어야 해요');
    else {
      if (r.pairs.length > MAX_PAIRS) errors.push(`report.pairs: 짝은 최대 ${MAX_PAIRS}개예요`);
      const ids = new Set();
      r.pairs.forEach((p, i) => {
        const at = `report.pairs[${i}]`;
        if (p === null || typeof p !== 'object') { errors.push(`${at}: 객체여야 해요`); return; }
        for (const side of ['left', 'right']) if (!ACTIVITY_IDS.includes(p[side])) errors.push(`${at}.${side}: 알 수 없는 활동이에요`);
        if (p.left === p.right && p.left !== undefined) errors.push(`${at}: 같은 활동끼리는 짝이 될 수 없어요`);
        if (p.id !== undefined) { if (typeof p.id !== 'string' || ids.has(p.id)) errors.push(`${at}.id: 비어 있거나 겹쳐요`); else ids.add(p.id); }
        if (p.label !== undefined && typeof p.label !== 'string') errors.push(`${at}.label: 글자여야 해요`);
      });
    }
  }
  return errors;
}
