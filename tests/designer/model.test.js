// Designer settings model (step 10): 3-state cells, tables, validation, CSV / JSON round trip, thresholds, scoring fallback order and parity.
import { describe, expect, it } from 'vitest';
import {
  CELL, TABLE_LINKS, TABLE_SCORE, TABLE_THRESHOLDS, addRow, applyTable, cellState, createEmptySettings, getTable, isAllUnset, removeRow, tableIds, validateSettings,
} from '../../src/designer/model.js';
import { ACTIVITY_IDS, TAG_DICTIONARY, tagsOf } from '../../src/designer/dictionary.js';
import { allTablesCsv, cellToText, diffSettings, importTableCsv, parseCsv, parseSettingsJson, parseTableCsv, settingsToJson, tableToCsv, textToCell } from '../../src/designer/io.js';
import { THRESHOLD_CATALOG, applyThresholds, thresholdKey } from '../../src/designer/thresholds.js';
import { configTagWeights, evaluateWithSettings, scoreActivityUnits } from '../../src/designer/evaluate.js';
import { getActiveDesigner, setActiveDesigner } from '../../src/designer/active.js';
import { computeActivityScore, defaultTagWeights } from '../../src/scoring_v3/index.js';
import { sampleSet, sampleUnits } from '../../src/designer/sample.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import flags from '../../src/config/activityScoreFlags.json';

const withScore = (act, correct, errors = {}) => applyTable(createEmptySettings(), TABLE_SCORE, { cells: { [act]: { correct, ...errors } } });
const unit = (tags, rt = 500) => ({ id: `u${Math.random()}`, tags, measures: { rt_ms: rt }, attrs: {} });

describe('3-state cells (UNSET is never 0)', () => {
  it('null / missing = unset, 0 = zero, number = value', () => {
    expect(cellState(null)).toBe(CELL.UNSET);
    expect(cellState(undefined)).toBe(CELL.UNSET);
    expect(cellState(0)).toBe(CELL.ZERO);
    expect(cellState(0.5)).toBe(CELL.VALUE);
  });
  it('a stored 0 stays 0 and a blank stays blank (not stored): the table shows them differently', () => {
    const s = withScore('song_word', 1, { OMI: 0 });
    const t = getTable(s, TABLE_SCORE);
    expect(t.cells.song_word.correct).toBe(1);
    expect(t.cells.song_word.OMI).toBe(0);
    expect(t.cells.song_word.LAT).toBeNull();
    expect(s.activityScoreWeights.song_word.errors).toEqual({ OMI: 0 });
  });
  it('malformed cells (negative, text, NaN) are refused when applied', () => {
    for (const bad of [-1, 'x', Number.NaN, Infinity]) expect(() => withScore('song_word', bad), String(bad)).toThrow(TypeError);
  });
  it('an empty document is "all unset"; any set cell is not', () => {
    expect(isAllUnset(createEmptySettings())).toBe(true);
    expect(isAllUnset(null)).toBe(true);
    expect(isAllUnset(withScore('song_word', 1))).toBe(false);
    expect(isAllUnset(applyTable(createEmptySettings(), TABLE_LINKS, { cells: { song_word: { selective: 0 } } }))).toBe(false);
  });
});

describe('tables', () => {
  it('there is a table for the score weights, the links, the thresholds and num / den of every map and activity', () => {
    const ids = tableIds(createEmptySettings());
    expect(ids).toContain(TABLE_SCORE); expect(ids).toContain(TABLE_LINKS); expect(ids).toContain(TABLE_THRESHOLDS);
    expect(ids).toContain('calcValueMaps/instruction_key/num'); expect(ids).toContain('elementMaps/dictation/den');
    expect(ids).toHaveLength(3 + 3 * 8 * 2);
  });
  it('score table: rows = activities; a tag that the activity cannot produce is not editable', () => {
    const t = getTable(createEmptySettings(), TABLE_SCORE);
    expect(t.rows.map((r) => r.id)).toEqual(ACTIVITY_IDS);
    expect(t.enabled('song_word', 'LAT')).toBe(true);
    expect(t.enabled('song_word', 'SWF')).toBe(false);
  });
  it('rows are added / removed for ① values and indicators, with a safe id', () => {
    let s = addRow(createEmptySettings(), 'calcValueMaps', 'song_word', 'hit_count', { type: 'count' });
    s = applyTable(s, 'calcValueMaps/song_word/num', { cells: { hit_count: { HIT: 1, LAT: 0 } } });
    const t = getTable(s, 'calcValueMaps/song_word/num');
    expect(t.rows.map((r) => r.id)).toEqual(['hit_count']);
    expect(t.cols.map((c) => c.id)).toEqual([...tagsOf('song_word'), 'trial_count']);
    expect(t.cells.hit_count.HIT).toBe(1); expect(t.cells.hit_count.LAT).toBe(0); expect(t.cells.hit_count.OMI).toBeNull();
    expect(() => addRow(s, 'calcValueMaps', 'song_word', 'hit_count')).toThrow(/already/);
    expect(() => addRow(s, 'calcValueMaps', 'song_word', 'bad id!')).toThrow(TypeError);
    expect(() => addRow(s, 'calcValueMaps', 'song_word', 'trial_count')).toThrow(/built in/);
    expect(removeRow(s, 'calcValueMaps', 'song_word', 'hit_count').calcValueMaps).toEqual({});
  });
  it('row attributes (type, direction) are kept', () => {
    let s = addRow(createEmptySettings(), 'indicatorMaps', 'song_word', 'acc', { direction: 'lower' });
    expect(getTable(s, 'indicatorMaps/song_word/num').rows[0].attr).toBe('lower');
    s = applyTable(s, 'indicatorMaps/song_word/num', { cells: { acc: {} }, attrs: { acc: 'higher' } });
    expect(s.indicatorMaps.song_word.acc.direction).toBe('higher');
  });
});

describe('validation: normalization warnings (not blockers), malformed values are errors', () => {
  const ratio = (num, den) => {
    let s = addRow(createEmptySettings(), 'calcValueMaps', 'song_word', 'rate');
    s = applyTable(s, 'calcValueMaps/song_word/num', { cells: { rate: num } });
    return applyTable(s, 'calcValueMaps/song_word/den', { cells: { rate: den } });
  };
  it('ratio mode: numerator and denominator weights should each sum to 1; sum / count mode has no such rule', () => {
    expect(validateSettings(ratio({ HIT: 0.5, LAT: 0.5 }, { trial_count: 1 })).warnings.filter((w) => /합이/.test(w))).toEqual([]);
    const bad = validateSettings(ratio({ HIT: 2, LAT: 1 }, { trial_count: 3 }));
    expect(bad.errors).toEqual([]);
    expect(bad.warnings.some((w) => /분자 가중치 합이 3/.test(w))).toBe(true);
    expect(bad.warnings.some((w) => /분모 가중치 합이 3/.test(w))).toBe(true);
    expect(validateSettings(ratio({ HIT: 2, LAT: 1 }, {})).warnings.filter((w) => /합이/.test(w))).toEqual([]); // sum mode
  });
  it('score weights: an error weight above the correct weight, a zero correct weight and unset cells are warned about', () => {
    const w = validateSettings(withScore('song_word', 1, { OMI: 2 })).warnings.join('\n');
    expect(w).toMatch(/OMI \(2\)가 맞음\(1\)보다 커서/);
    expect(w).toMatch(/미정 1칸 \(LAT\)/);
    expect(validateSettings(withScore('song_word', 0)).warnings.join('\n')).toMatch(/맞음 가중치가 0/);
  });
  it('malformed documents are errors (and an unknown activity / tag too)', () => {
    const s = createEmptySettings();
    s.activityScoreWeights.nope = { correct: 1 };
    s.activityScoreWeights.song_word = { correct: -1, errors: { SWF: 1 } };
    const v = validateSettings(s);
    expect(v.errors.some((e) => /알 수 없는 활동 nope/.test(e))).toBe(true);
    expect(v.errors.some((e) => /correct/.test(e))).toBe(true);
    expect(v.errors.some((e) => /SWF/.test(e))).toBe(true);
    expect(validateSettings({ ...createEmptySettings(), schemaVersion: 99 }).errors[0]).toMatch(/schemaVersion/);
    expect(validateSettings(null).errors).toHaveLength(1);
  });
  it('an unfinished row (unset cells) is warned about per table', () => {
    const s = addRow(createEmptySettings(), 'calcValueMaps', 'song_word', 'x');
    const v = validateSettings(s);
    expect(v.byTable['calcValueMaps/song_word/num'].warnings[0]).toMatch(/미정 \d+칸/);
  });
});

describe('CSV: one CSV per table, empty = UNSET, "0" = ZERO, round trip safe', () => {
  it('cell text rules', () => {
    expect(cellToText(null)).toBe(''); expect(cellToText(0)).toBe('0'); expect(cellToText(0.25)).toBe('0.25');
    expect(textToCell('')).toBeNull(); expect(textToCell('  ')).toBeNull(); expect(textToCell('0')).toBe(0); expect(textToCell(' 0.5 ')).toBe(0.5);
    expect(() => textToCell('-1')).toThrow(); expect(() => textToCell('abc')).toThrow();
  });
  it('RFC 4180: quotes, commas, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,"b,c","d""e"\r\n1,2,3\r\n')).toEqual([['a', 'b,c', 'd"e'], ['1', '2', '3']]);
  });
  it('every table of a fully filled document survives export -> import unchanged (0 stays 0, blank stays blank)', () => {
    let s = createEmptySettings();
    for (const a of ACTIVITY_IDS) {
      s = applyTable(s, TABLE_SCORE, { cells: { [a]: { correct: 1, [TAG_DICTIONARY[a].errors[0]]: 0, [TAG_DICTIONARY[a].errors[1]]: 0.37 } } });
      s = addRow(s, 'calcValueMaps', a, 'v1', { type: 'rate' });
      s = applyTable(s, `calcValueMaps/${a}/num`, { cells: { v1: { [TAG_DICTIONARY[a].correct[0]]: 0.5, [TAG_DICTIONARY[a].errors[0]]: 0 } } });
      s = applyTable(s, `calcValueMaps/${a}/den`, { cells: { v1: { trial_count: 1 / 3 } } });
      s = addRow(s, 'indicatorMaps', a, 'i1', { direction: 'lower' });
      s = applyTable(s, `indicatorMaps/${a}/num`, { cells: { i1: { v1: 1 } } });
      s = applyTable(s, `elementMaps/${a}/num`, { cells: { selective: { v1: 2 } } });
    }
    s = applyTable(s, TABLE_LINKS, { cells: { song_word: { selective: 1, sustained: 0 } } });
    s = applyTable(s, TABLE_THRESHOLDS, { cells: { [thresholdKey(THRESHOLD_CATALOG[0])]: { value: 123.5 } } });
    const files = allTablesCsv(s);
    expect(files.length).toBeGreaterThan(20);
    let rebuilt = createEmptySettings();
    // rows must exist before their cells are imported (a CSV of a map table brings its rows with it)
    for (const f of files) rebuilt = importTableCsv(rebuilt, f.text).settings;
    expect(diffSettings(s, rebuilt)).toEqual([]);
    expect(rebuilt.activityScoreWeights).toEqual(s.activityScoreWeights);
    expect(rebuilt.calcValueMaps).toEqual(s.calcValueMaps);
    expect(rebuilt.tagThresholds).toEqual(s.tagThresholds);
  });
  it('an import names the table in its first cell; unknown tables, columns, rows and bad numbers are reported', () => {
    const s = createEmptySettings();
    expect(() => parseTableCsv('nope,,A\r\nx,,1\r\n', s)).toThrow(/알려진 표/);
    const csv = tableToCsv(getTable(s, TABLE_SCORE)).replace('song_word,,', 'song_word,,').split('\r\n');
    csv[0] += ',BOGUS'; // an unknown column
    expect(parseTableCsv(`${csv.join('\r\n')}`, s).warnings.some((w) => /BOGUS/.test(w))).toBe(true);
    expect(() => parseTableCsv(`${TABLE_SCORE},,correct\r\nsong_word,,-3\r\n`, s)).toThrow(/valid weight/);
    expect(parseTableCsv(`${TABLE_SCORE},,correct\r\nghost,,1\r\n`, s).warnings[0]).toMatch(/ghost/);
    expect(() => parseTableCsv('', s)).toThrow();
  });
  it('JSON: round trip, schema check, validation errors block, diff lists the changed cells', () => {
    const s = withScore('song_word', 1, { OMI: 0 });
    const back = parseSettingsJson(settingsToJson(s));
    expect(back.errors).toEqual([]);
    expect(diffSettings(s, back.settings)).toEqual([]);
    expect(parseSettingsJson('{').errors[0]).toMatch(/JSON/);
    expect(parseSettingsJson('{"schemaVersion":7}').settings).toBeNull();
    const bad = JSON.parse(settingsToJson(s)); bad.activityScoreWeights.song_word.correct = -5;
    expect(parseSettingsJson(JSON.stringify(bad)).settings).toBeNull();
    const d = diffSettings(createEmptySettings(), s);
    expect(d).toContainEqual({ table: TABLE_SCORE, row: 'song_word', col: 'correct', before: null, after: 1 });
  });
});

describe('thresholds', () => {
  it('every threshold has its current default; blank overrides change nothing; numeric overrides are laid over a COPY', () => {
    expect(THRESHOLD_CATALOG.length).toBeGreaterThanOrEqual(18);
    const song = ACTIVITY_MODULES.song_word.settings();
    expect(song.windows.hitEndMs).toBe(THRESHOLD_CATALOG.find((t) => t.activityId === 'song_word' && t.path === 'windows.hitEndMs').default);
    const none = createEmptySettings();
    expect(applyThresholds('song_word', song, none)).toBe(song);
    const over = applyTable(none, TABLE_THRESHOLDS, { cells: { 'song_word/windows.hitEndMs': { value: 999 }, 'shape_direction_switch/responseWindowMs.1': { value: 1234 }, 'instruction_key/judgementWindows.cor.startMs': { value: 0 }, 'instruction_key/judgementWindows.cor.endMs': { value: 3000 } } });
    expect(applyThresholds('song_word', song, over).windows).toMatchObject({ hitEndMs: 999, lateToleranceMs: song.windows.lateToleranceMs });
    expect(song.windows.hitEndMs).not.toBe(999);
    expect(applyThresholds('shape_direction_switch', ACTIVITY_MODULES.shape_direction_switch.settings(), over).responseWindowMs).toEqual([150, 1234]);
    const ik = applyThresholds('instruction_key', ACTIVITY_MODULES.instruction_key.settings(), over).judgementWindows;
    expect(ik.cor).toEqual({ startMs: 0, endMs: 3000, isSet: true });
    expect(ik.lat.isSet).toBe(false); // still not set
  });
  it('the registry applies the ACTIVE designer thresholds to every activity settings (and nothing when empty)', () => {
    setActiveDesigner(null);
    const before = JSON.stringify(ACTIVITY_MODULES.voice_reaction.settings());
    setActiveDesigner(applyTable(createEmptySettings(), TABLE_THRESHOLDS, { cells: { 'voice_reaction/windows.hitEndMs': { value: 1111 } } }));
    expect(ACTIVITY_MODULES.voice_reaction.settings().windows.hitEndMs).toBe(1111);
    setActiveDesigner(null);
    expect(JSON.stringify(ACTIVITY_MODULES.voice_reaction.settings())).toBe(before);
  });
});

describe('scoring entry point: designer settings first, then the config fallback', () => {
  const units = [unit(['HIT']), unit(['HIT']), unit(['LAT']), unit(['OMI']), unit(['HIT', 'MUL'])];
  it('with ALL cells unset the result is exactly the old config result (flag on: demo weights; flag off: 가중치 미설정)', () => {
    for (const useProvisional of [true, false]) {
      for (const designer of [null, createEmptySettings(), applyTable(createEmptySettings(), TABLE_LINKS, { cells: { song_word: { selective: 1 } } })]) {
        for (const act of ACTIVITY_IDS) {
          const u = sampleUnits(act);
          expect(scoreActivityUnits(u, act, { designer, useProvisional }), `${act} ${useProvisional}`).toEqual(computeActivityScore(u, { tagWeights: configTagWeights({ useProvisional }) }));
        }
      }
    }
    expect(scoreActivityUnits(units, 'song_word', { designer: null, useProvisional: false }).status).toBe('unset');
    expect(scoreActivityUnits(units, 'song_word', { designer: null }).status).toBe(flags.useProvisionalActivityScoreWeights ? 'ok' : 'unset');
  });
  it('the ACTIVE holder is used when no designer is passed', () => {
    setActiveDesigner(withScore('song_word', 1, { OMI: 0, LAT: 0.5 }));
    expect(getActiveDesigner().settingsVersion).toBe(0);
    expect(scoreActivityUnits(units, 'song_word', { useProvisional: false }).status).toBe('ok');
    setActiveDesigner(null);
    expect(scoreActivityUnits(units, 'song_word', { useProvisional: false }).status).toBe('unset');
  });
  it('the same numbers as the existing computation (the existing fake weights) give the existing scores', () => {
    const fake = { HIT: 1, COR: 1, CRJ: 1, LAT: 0.5, OMI: 0.25 };
    const s = withScore('song_word', 1, { LAT: 0.5, OMI: 0.25 });
    for (let i = 0; i < 25; i += 1) {
      const us = Array.from({ length: 1 + (i % 9) }, (_, k) => unit([['HIT', 'LAT', 'OMI'][(i + k * 7) % 3]]));
      expect(scoreActivityUnits(us, 'song_word', { designer: s }), String(i)).toEqual(computeActivityScore(us, { tagWeights: { ...defaultTagWeights(), ...fake } }));
    }
  });
  it('UNSET is never 0: a correct weight left blank, or an unset tag that occurs in the data, makes the score "not scorable"', () => {
    const noCorrect = applyTable(createEmptySettings(), TABLE_SCORE, { cells: { song_word: { OMI: 0 } } });
    expect(scoreActivityUnits(units, 'song_word', { designer: noCorrect })).toMatchObject({ status: 'unset', reason: 'correct_weight_unset' });
    const partial = withScore('song_word', 1, { OMI: 0 }); // LAT is unset and occurs
    expect(scoreActivityUnits(units, 'song_word', { designer: partial })).toMatchObject({ status: 'unset', reason: 'tag_weight_unset', tags: ['LAT'] });
    expect(scoreActivityUnits([unit(['HIT']), unit(['OMI'])], 'song_word', { designer: partial }).status).toBe('ok'); // the unset tag does not occur
    const zero = withScore('song_word', 1, { OMI: 0, LAT: 0 }); // explicit ZERO is a value
    expect(scoreActivityUnits(units, 'song_word', { designer: zero }).status).toBe('ok');
  });
  it('an error weight above the correct weight is "invalid" (가중치 오류), as before', () => {
    expect(scoreActivityUnits(units, 'song_word', { designer: withScore('song_word', 1, { OMI: 2, LAT: 0 }) }).status).toBe('invalid');
  });
});

describe('② values, indicators, elements from the maps', () => {
  const build = () => {
    let s = withScore('song_word', 1, { OMI: 0, LAT: 0.5 });
    s = addRow(s, 'calcValueMaps', 'song_word', 'hit_rate', { type: 'rate' });
    const num = Object.fromEntries(tagsOf('song_word').concat('trial_count').map((c) => [c, 0])); num.HIT = 1;
    s = applyTable(s, 'calcValueMaps/song_word/num', { cells: { hit_rate: num } });
    s = applyTable(s, 'calcValueMaps/song_word/den', { cells: { hit_rate: { ...Object.fromEntries(tagsOf('song_word').map((c) => [c, 0])), trial_count: 1 } } });
    s = addRow(s, 'indicatorMaps', 'song_word', 'accuracy');
    s = applyTable(s, 'indicatorMaps/song_word/num', { cells: { accuracy: { hit_rate: 1 } } });
    s = applyTable(s, TABLE_LINKS, { cells: { song_word: { selective: 1, sustained: 0 } } });
    s = applyTable(s, 'elementMaps/song_word/num', { cells: { selective: { hit_rate: 1 } } });
    return s;
  };
  const units = [unit(['HIT']), unit(['HIT']), unit(['OMI']), unit(['LAT'])];
  it('a complete chain gives numbers; the other elements say 가중치 미설정 / 관계 없음', () => {
    const r = evaluateWithSettings(build(), 'song_word', units);
    expect(r.values.hit_rate).toMatchObject({ status: 'ok', value: 0.5 });
    expect(r.indicators.accuracy).toMatchObject({ status: 'ok', value: 0.5 });
    expect(r.elements.selective).toMatchObject({ status: 'ok', value: 0.5, linkWeight: 1 });
    expect(r.elements.sustained).toMatchObject({ status: 'unset', reason: 'no_relation' });
    expect(r.elements.working_memory).toMatchObject({ status: 'unset', reason: 'link_unset' });
    expect(r.activityScore.status).toBe('ok');
  });
  it('an unset cell in a row makes the value, the indicator and the element that use it "unset", never 0', () => {
    const s = build();
    delete s.calcValueMaps.song_word.hit_rate.num.OMI;
    const r = evaluateWithSettings(s, 'song_word', units);
    expect(r.values.hit_rate).toMatchObject({ status: 'unset', reason: 'cells_unset' });
    expect(r.indicators.accuracy).toMatchObject({ status: 'unset', reason: 'depends_on_unset_value' });
    expect(r.elements.selective).toMatchObject({ status: 'unset', reason: 'depends_on_unset_value' });
  });
  it('with nothing set every result is "unset" (as in the app today) and no value is invented', () => {
    for (const act of ACTIVITY_IDS) {
      const r = evaluateWithSettings(createEmptySettings(), act, sampleSet()[act], { useProvisional: false });
      expect(r.indicators).toEqual({});
      expect(Object.values(r.elements).every((e) => e.status === 'unset')).toBe(true);
      expect(r.activityScore.status).toBe('unset');
    }
  });
});

describe('result card parity (nothing set = exactly as before)', () => {
  it('buildResultCards gives the old texts with no designer settings, with an empty document, and with only unrelated cells set', async () => {
    const { buildResultCards } = await import('../../src/flow/resultCards.js');
    const plan = [{ activityId: 'song_word', name: '노래 속 단어 찾기', status: 'completed', sessionId: 's1' }, { activityId: 'dictation', name: '받아 말하기', status: 'failed' }];
    const records = new Map([['s1', { data: { units: sampleUnits('song_word') } }]]);
    for (const useProvisional of [true, false]) {
      setActiveDesigner(null);
      const base = buildResultCards(plan, records, { useProvisional });
      expect(base[0].text).toBe(useProvisional ? '83점' : '가중치 미설정');
      expect(base[1].text).toBe('(오류 발생)');
      setActiveDesigner(createEmptySettings());
      expect(buildResultCards(plan, records, { useProvisional })).toEqual(base);
      setActiveDesigner(applyTable(createEmptySettings(), TABLE_LINKS, { cells: { song_word: { selective: 1 } } }));
      expect(buildResultCards(plan, records, { useProvisional })).toEqual(base);
    }
    setActiveDesigner(withScore('song_word', 1, { OMI: 0, LAT: 0.5 }));
    expect(buildResultCards(plan, records, { useProvisional: false })[0].text).toBe('83점');
    setActiveDesigner(null);
  });
});
