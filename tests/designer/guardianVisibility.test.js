// 보호자 열람 범위(설정 문서의 선택 키 guardianVisibility): 없으면 가장 좁음(날짜별 참여 여부만), 검증, 옛 저장본, 내보내기·비교.
import { describe, expect, it } from 'vitest';
import { createEmptySettings, validateSettings } from '../../src/designer/model.js';
import { diffSettings, parseSettingsJson, settingsToJson } from '../../src/designer/io.js';
import { GUARDIAN_DEFAULTS, guardianVisibilityOf, validateGuardianVisibility } from '../../src/results/visibility.js';

describe('guardianVisibility', () => {
  it('no key (an old saved version) = the narrowest: nothing but the participation status; the participant defaults are not copied', () => {
    expect(guardianVisibilityOf(createEmptySettings())).toEqual({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: false });
    expect(guardianVisibilityOf(null)).toEqual(GUARDIAN_DEFAULTS); expect(Object.values(GUARDIAN_DEFAULTS).every((v) => v === false)).toBe(true);
    expect(guardianVisibilityOf({ guardianVisibility: { activityScores: true, trend: 'yes' } })).toEqual({ activityScores: true, elementScores: false, processingSpeedMs: false, trend: false });
  });
  it('validation: shape, unknown keys and non-booleans are errors; widening beyond the participant is only a warning', () => {
    expect(validateGuardianVisibility(undefined)).toEqual({ errors: [], warnings: [] });
    expect(validateGuardianVisibility(null).errors).toHaveLength(1); expect(validateGuardianVisibility([]).errors).toHaveLength(1);
    expect(validateGuardianVisibility({ scores: true }).errors[0]).toMatch(/알 수 없는 항목/); expect(validateGuardianVisibility({ trend: 1 }).errors[0]).toMatch(/켬\/끔/);
    expect(validateGuardianVisibility({ trend: true }, {}).warnings.join()).toMatch(/활동 점수나 요소 점수/);
    expect(validateGuardianVisibility({ elementScores: true }, {}).warnings.join()).toMatch(/참가자에게는 보이지 않는/); // the participant default hides element scores
    expect(validateGuardianVisibility({ activityScores: true }, {}).warnings).toEqual([]); // the participant default shows activity scores
  });
  it('validateSettings reports it; a saved old version without the key is valid; the key survives export / import and shows in a version compare', () => {
    const old = createEmptySettings(); expect(validateSettings(old).errors).toEqual([]);
    const bad = { ...old, guardianVisibility: { x: true } }; expect(validateSettings(bad).errors.join()).toMatch(/guardianVisibility\.x/);
    const wide = { ...old, guardianVisibility: { activityScores: true, elementScores: false, processingSpeedMs: false, trend: false } };
    const back = parseSettingsJson(settingsToJson(wide)); expect(back.errors).toEqual([]); expect(back.settings.guardianVisibility).toEqual(wide.guardianVisibility);
    expect(diffSettings(old, wide).some((d) => d.table === 'guardianVisibility' && d.row === 'activityScores')).toBe(true);
    expect(parseSettingsJson(JSON.stringify({ ...old, guardianVisibility: 3 })).errors[0]).toMatch(/객체/);
  });
});
