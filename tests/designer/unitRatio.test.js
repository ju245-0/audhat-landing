// unit_ratio (per-unit ratio) and time (mean / median / sd of rt_ms) values of the ①→② menu.
import { describe, expect, it } from 'vitest';
import { computeValues } from '../../src/scoring_v3/index.js';
import { predicateIsSubset } from '../../src/scoring_v3/tags.js';
import { validateActivityDefinition } from '../../src/scoring_v3/validate.js';
import { addRow, applyTable, createEmptySettings, getTable, validateSettings } from '../../src/designer/model.js';
import { evaluateWithSettings } from '../../src/designer/evaluate.js';
import { allTablesCsv, importTableCsv, parseSettingsJson, settingsToJson } from '../../src/designer/io.js';
import { applyAllExamples } from '../../src/designer/preset.js';

const u = (id, tags, rt = null) => ({ id, tags, measures: rt === null ? {} : { rt_ms: rt }, attrs: {} });
// voice_reaction units: several tags on one unit (OMI + MUL, LAT + WRG)
const voice = [u('1', ['HIT'], 400), u('2', ['HIT', 'MUL'].slice(0, 1), 500), u('3', ['LAT', 'WRG'], 900), u('4', ['OMI', 'MUL']), u('5', ['CRJ']), u('6', ['COM']), u('7', ['LAT'], 1100)];

const ratio = (num, den) => ({ kind: 'unit_ratio', type: 'rate', numerator: num, denominator: den });
const any = (...tags) => ({ mode: 'any', tags });
const none = (...tags) => ({ mode: 'none', tags });
const ALL = { mode: 'all', tags: [] };
const val = (def, units) => computeValues({ x: def }, units).x;

describe('engine: unit_ratio', () => {
  it('counts each unit once, even when it carries several listed tags', () => {
    // hit_acc = HAS_ANY{HIT} / HAS_ANY{HIT,OMI,WRG,LAT}: units 1,2 (HIT) of units 1,2,3,4,7 -> 2/5
    expect(val(ratio(any('HIT'), any('HIT', 'OMI', 'WRG', 'LAT')), voice)).toMatchObject({ status: 'ok', value: 2 / 5, type: 'rate' });
    // no_omit = HAS_ANY{HIT,WRG,LAT} / HAS_ANY{HIT,OMI,WRG,LAT}: unit 3 carries LAT and WRG (counted once) -> 4/5
    expect(val(ratio(any('HIT', 'WRG', 'LAT'), any('HIT', 'OMI', 'WRG', 'LAT')), voice).value).toBe(4 / 5);
    expect(val(ratio(any('CRJ'), any('CRJ', 'COM')), voice).value).toBe(1 / 2);
  });
  it('HAS_NONE over ALL, and ALL / ALL', () => {
    expect(val(ratio(none('OMI'), ALL), voice).value).toBe(6 / 7);
    expect(val(ratio(none('LAT', 'OMI'), ALL), voice).value).toBe(4 / 7);
    expect(val(ratio(ALL, ALL), voice).value).toBe(1);
  });
  it('practice and invalid units are left out', () => {
    expect(val(ratio(none('OMI'), ALL), [...voice, { ...u('p', ['OMI']), practice: true }, { ...u('q', ['OMI']), invalid: true }]).value).toBe(6 / 7);
  });
  it('zero denominator = insufficient (undefined, not 0)', () => {
    expect(val(ratio(any('HIT'), any('HIT', 'OMI')), [u('a', ['CRJ'])])).toMatchObject({ status: 'insufficient', value: null });
    expect(val(ratio(none('OMI'), ALL), [])).toMatchObject({ status: 'insufficient', value: null });
  });
  it('numerator units are also restricted to the denominator (AND)', () => {
    expect(val(ratio(any('CRJ'), any('COM')), voice).value).toBe(0); // no unit is both: 0 of 1
  });
  it('subset check: static rules and the definition validator', () => {
    expect(predicateIsSubset(any('HIT'), any('HIT', 'OMI'))).toBe(true);
    expect(predicateIsSubset(any('HIT', 'LAT'), any('HIT'))).toBe(false);
    expect(predicateIsSubset(none('OMI', 'LAT'), none('OMI'))).toBe(true);
    expect(predicateIsSubset(none('OMI'), none('OMI', 'LAT'))).toBe(false);
    expect(predicateIsSubset(none('OMI'), ALL)).toBe(true);
    expect(predicateIsSubset(ALL, any('HIT'))).toBe(false);
    const def = (v) => validateActivityDefinition({ activityId: 'voice_reaction', values: { x: v }, indicators: { x: { numerator: [{ ref: 'value:x', weight: 1 }] } } });
    expect(def(ratio(any('HIT'), any('HIT', 'OMI'))).errors).toEqual([]);
    expect(def(ratio(any('HIT', 'LAT'), any('HIT'))).errors.join()).toMatch(/subset/);
    expect(def(ratio(any('XXX'), ALL)).errors.join()).toMatch(/unknown tag/);
    expect(def(ratio({ mode: 'bad', tags: [] }, ALL)).errors.join()).toMatch(/mode/);
  });
});

describe('designer: rows, validation, evaluation', () => {
  const build = () => {
    let s = createEmptySettings();
    s = addRow(s, 'calcValueMaps', 'voice_reaction', 'hit_acc');
    s = applyTable(s, 'calcValueMaps/voice_reaction/num', { cells: { hit_acc: { HIT: 1 } }, attrs: { hit_acc: 'unit_ratio:any' } });
    s = applyTable(s, 'calcValueMaps/voice_reaction/den', { cells: { hit_acc: { HIT: 1, OMI: 1, WRG: 1, LAT: 1 } }, attrs: { hit_acc: 'unit_ratio:any' } });
    s = addRow(s, 'calcValueMaps', 'voice_reaction', 'rt_mean_ms');
    s = applyTable(s, 'calcValueMaps/voice_reaction/num', { cells: { rt_mean_ms: {} }, attrs: { rt_mean_ms: 'time:mean' } });
    return s;
  };
  it('stores the definition on the row and shows it in the select text of both tables', () => {
    const s = build();
    expect(s.calcValueMaps.voice_reaction.hit_acc).toMatchObject({ kind: 'unit_ratio', type: 'rate', numMode: 'any', denMode: 'any' });
    expect(s.calcValueMaps.voice_reaction.rt_mean_ms).toMatchObject({ kind: 'aggregate', type: 'time_ms', fn: 'mean' });
    expect(getTable(s, 'calcValueMaps/voice_reaction/den').rows.find((r) => r.id === 'hit_acc').attr).toBe('unit_ratio:any');
    expect(getTable(s, 'calcValueMaps/voice_reaction/num').rows.find((r) => r.id === 'rt_mean_ms').attr).toBe('time:mean');
  });
  it('the 종류 select offers the types, unit_ratio:any|none|all and time:mean|median|sd', () => {
    const t = getTable(addRow(createEmptySettings(), 'calcValueMaps', 'voice_reaction', 'x'), 'calcValueMaps/voice_reaction/num');
    expect(t.attrOptions).toEqual(['count', 'rate', 'time_ms', 'other', 'unit_ratio:any', 'unit_ratio:none', 'unit_ratio:all', 'time:mean', 'time:median', 'time:sd']);
  });
  it('validation: unknown tag, tags with ALL, trial_count, empty set, not a subset', () => {
    const bad = (num, numMode, den, denMode) => {
      let s = addRow(createEmptySettings(), 'calcValueMaps', 'voice_reaction', 'x');
      s = applyTable(s, 'calcValueMaps/voice_reaction/num', { cells: { x: num }, attrs: { x: `unit_ratio:${numMode}` } });
      s = applyTable(s, 'calcValueMaps/voice_reaction/den', { cells: { x: den }, attrs: { x: `unit_ratio:${denMode}` } });
      return validateSettings(s);
    };
    expect(bad({ HIT: 1 }, 'any', { HIT: 1, OMI: 1 }, 'any').errors).toEqual([]);
    expect(bad({ ANT: 1 }, 'any', {}, 'all').errors.join()).toMatch(/없는 태그/);
    expect(bad({ HIT: 1 }, 'any', { HIT: 1 }, 'all').errors.join()).toMatch(/all/);
    expect(bad({ trial_count: 1 }, 'any', {}, 'all').errors.join()).toMatch(/trial_count/);
    expect(bad({}, 'any', {}, 'all')).toMatchObject({ errors: [] });
    expect(bad({}, 'any', {}, 'all').warnings.join()).toMatch(/태그가 하나도 없어요/);
    expect(bad({ HIT: 1, LAT: 1 }, 'any', { HIT: 1 }, 'any').errors.join()).toMatch(/일부여야/);
  });
  it('evaluates on hand-made units: hit_acc = 2/5, rt mean = (400+500+900+1100)/4', () => {
    let s = build();
    s = addRow(s, 'indicatorMaps', 'voice_reaction', 'hit_acc', { label: '목표 반응 정확도' });
    s = applyTable(s, 'indicatorMaps/voice_reaction/num', { cells: { hit_acc: { hit_acc: 1, rt_mean_ms: 0 } } });
    const r = evaluateWithSettings(s, 'voice_reaction', voice);
    expect(r.values.hit_acc).toMatchObject({ status: 'ok', value: 2 / 5 });
    expect(r.values.rt_mean_ms).toMatchObject({ status: 'ok', value: 725, type: 'time_ms' });
    expect(r.indicators.hit_acc.value).toBe(2 / 5);
  });
  it('median and sd; sd needs two measured units', () => {
    let s = createEmptySettings();
    for (const [id, fn] of [['med', 'median'], ['sd', 'sd']]) { s = addRow(s, 'calcValueMaps', 'voice_reaction', id); s = applyTable(s, 'calcValueMaps/voice_reaction/num', { cells: { [id]: {} }, attrs: { [id]: `time:${fn}` } }); }
    const r = evaluateWithSettings(s, 'voice_reaction', voice);
    expect(r.values.med.value).toBe(700);
    expect(r.values.sd.value).toBeCloseTo(Math.sqrt(((400 - 725) ** 2 + (500 - 725) ** 2 + (900 - 725) ** 2 + (1100 - 725) ** 2) / 3), 6);
    expect(evaluateWithSettings(s, 'voice_reaction', [u('a', ['HIT'], 400)]).values.sd.status).toBe('insufficient');
  });
  it('time values are never mixed with ratio values and only feed processing speed', () => {
    let s = build();
    s = applyTable(s, 'elementMaps/voice_reaction/num', { cells: { sustained: { hit_acc: 0.5, rt_mean_ms: 0.5 } } });
    expect(validateSettings(s).errors.join()).toMatch(/섞을 수 없어요/);
    s = applyTable(build(), 'elementMaps/voice_reaction/num', { cells: { sustained: { hit_acc: 0, rt_mean_ms: 1 } } });
    expect(validateSettings(s).errors.join()).toMatch(/정보처리속도 요소에만/);
    s = applyTable(build(), 'elementMaps/voice_reaction/num', { cells: { processing_speed: { hit_acc: 1, rt_mean_ms: 0 } } });
    expect(validateSettings(s).errors.join()).toMatch(/시간\(ms\) 값만/);
    s = applyTable(build(), 'elementMaps/voice_reaction/num', { cells: { processing_speed: { hit_acc: 0, rt_mean_ms: 1 } } });
    expect(validateSettings(s).errors).toEqual([]);
    const r = evaluateWithSettings(s, 'voice_reaction', voice); // processing speed works without a link cell
    expect(r.elements.processing_speed).toMatchObject({ status: 'ok', value: 725 });
  });
  it('JSON and CSV round trips keep definitions and markers', () => {
    let s = build();
    s = applyAllExamples(s);
    const back = parseSettingsJson(settingsToJson(s));
    expect(back.errors).toEqual([]);
    expect(back.settings.calcValueMaps.voice_reaction.hit_acc).toMatchObject({ kind: 'unit_ratio', numMode: 'any', denMode: 'any', num: { HIT: 1 } });
    expect(back.settings.calcValueMaps.voice_reaction.rt_mean_ms).toMatchObject({ kind: 'aggregate', fn: 'mean' });
    expect(back.settings.exampleCells['calcValueMaps/voice_reaction/num'].hit_acc.HIT).toBe(true);
    // CSV: every table, imported into an empty document with the rows pre-created (CSV adds rows of calcValueMaps by itself)
    let t = createEmptySettings();
    for (const f of allTablesCsv(s).filter((x) => x.filename.includes('calcValueMaps_voice_reaction'))) t = importTableCsv(t, f.text).settings;
    expect(t.calcValueMaps.voice_reaction.hit_acc).toMatchObject({ kind: 'unit_ratio', numMode: 'any', denMode: 'any' });
    expect(t.calcValueMaps.voice_reaction.hit_acc.den).toMatchObject({ HIT: 1, OMI: 1, WRG: 1, LAT: 1 });
    expect(t.calcValueMaps.voice_reaction.rt_mean_ms).toMatchObject({ kind: 'aggregate', fn: 'mean', type: 'time_ms' });
    expect(t.exampleCells['calcValueMaps/voice_reaction/num'].hit_acc.HIT).toBe(true);
  });
  it('the weighted-average mode is unchanged: COR / trial_count', () => {
    let s = addRow(createEmptySettings(), 'calcValueMaps', 'recall_answer', 'acc', { type: 'rate' });
    const cols = ['COR', 'WRG', 'OMI', 'NRS', 'INP', 'trial_count'];
    s = applyTable(s, 'calcValueMaps/recall_answer/num', { cells: { acc: Object.fromEntries(cols.map((c) => [c, c === 'COR' ? 1 : 0])) } });
    s = applyTable(s, 'calcValueMaps/recall_answer/den', { cells: { acc: Object.fromEntries(cols.map((c) => [c, c === 'trial_count' ? 1 : 0])) } });
    expect(evaluateWithSettings(s, 'recall_answer', [u('1', ['COR']), u('2', ['WRG']), u('3', ['COR']), u('4', ['OMI'])]).values.acc.value).toBe(0.5);
  });
});
