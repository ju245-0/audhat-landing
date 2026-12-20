// Which kinds of results a participant may see. PURE. A versioned part of the designer settings document: settings.resultVisibility.
import config from '../config/resultVisibility.json';

export const VISIBILITY_KEYS = Object.freeze(['activityScores', 'elementScores', 'processingSpeedMs', 'trend']);
export const VISIBILITY_DEFAULTS = Object.freeze({ ...config.defaults });
export const VISIBILITY_PROVISIONAL = config.provisional === true;
export const VISIBILITY_LABELS = Object.freeze({ ...config.labels });
export const RESULT_TEXTS = Object.freeze({ ...config.texts });

/** The four flags in force: the document's block over the defaults (a missing or non-boolean value falls back to the default). */
export function resultVisibilityOf(settings) {
  const v = settings?.resultVisibility;
  return Object.fromEntries(VISIBILITY_KEYS.map((k) => [k, typeof v?.[k] === 'boolean' ? v[k] : VISIBILITY_DEFAULTS[k]]));
}

/** Test / demo / check modes are designer and admin tools: they always show the activity scores (the flags only govern participants). */
export const visibilityFor = (mode, settings) => ((mode ?? 'regular') === 'regular' ? resultVisibilityOf(settings) : { ...VISIBILITY_DEFAULTS, activityScores: true });

/** The 추이 tab exists when `trend` is on AND at least one of the activity / element scores is visible (processing speed alone is not enough). */
export const trendTabVisible = (mode, settings) => { const v = visibilityFor(mode, settings); return Boolean(v.trend && (v.activityScores || v.elementScores)); };

/** Errors of a `resultVisibility` block ([] = ok). */
export function validateResultVisibility(v) {
  if (v === undefined) return [];
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return ['resultVisibility는 { activityScores, elementScores, processingSpeedMs, trend } 모양이어야 해요'];
  const errors = [];
  for (const [k, val] of Object.entries(v)) {
    if (!VISIBILITY_KEYS.includes(k)) errors.push(`resultVisibility.${k}: 알 수 없는 항목이에요`);
    else if (typeof val !== 'boolean') errors.push(`resultVisibility.${k}: 켬/끔(true/false)이어야 해요`);
  }
  return errors;
}

// ---- 보호자 열람 범위 (guardian): the same four flags, but the DEFAULT is the narrowest. A versioned part of the settings document: settings.guardianVisibility.
// The guardian role and screen do not exist yet; this is only the stored setting. Participation status of the days (완료 / 중단 / 미참여) is always the base and has no flag.
export const GUARDIAN_DEFAULTS = Object.freeze({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: false });
export const GUARDIAN_BASE_TEXT = '날짜별 참여 여부 (완료·중단 후 완료·중단·미참여)';
/** The four flags in force for a guardian: the document's block over the narrowest defaults (a missing or non-boolean value = off). */
export function guardianVisibilityOf(settings) {
  const v = settings?.guardianVisibility;
  return Object.fromEntries(VISIBILITY_KEYS.map((k) => [k, typeof v?.[k] === 'boolean' ? v[k] : GUARDIAN_DEFAULTS[k]]));
}
/** { errors, warnings } of a `guardianVisibility` block. Only the four known flags, each true / false. */
export function validateGuardianVisibility(v, settings = null) {
  const out = { errors: [], warnings: [] };
  if (v === undefined) return out;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) { out.errors.push('guardianVisibility는 { activityScores, elementScores, processingSpeedMs, trend } 모양이어야 해요'); return out; }
  for (const [k, val] of Object.entries(v)) {
    if (!VISIBILITY_KEYS.includes(k)) out.errors.push(`guardianVisibility.${k}: 알 수 없는 항목이에요`);
    else if (typeof val !== 'boolean') out.errors.push(`guardianVisibility.${k}: 켬/끔(true/false)이어야 해요`);
  }
  if (!out.errors.length) {
    const g = { ...GUARDIAN_DEFAULTS, ...v };
    if (g.trend && !g.activityScores && !g.elementScores) out.warnings.push('보호자 열람 범위: 날짜별 변화는 활동 점수나 요소 점수가 켜져 있어야 보여요');
    const p = resultVisibilityOf(settings ?? {});
    const wider = VISIBILITY_KEYS.filter((k) => g[k] && !p[k]);
    if (wider.length) out.warnings.push(`보호자 열람 범위: 참가자에게는 보이지 않는 항목을 보호자가 보게 돼요 (${wider.map((k) => VISIBILITY_LABELS[k]).join(', ')})`);
  }
  return out;
}
