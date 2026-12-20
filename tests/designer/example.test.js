// Example (starter) values: markers, preset seeding, reset, import / export, parity with an empty preset. NO real weight: every number is a test fixture.
import { afterEach, describe, expect, it } from 'vitest';
const preset = { format: 'audhat-designer-settings', schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {}, personalization: {} }; // an EMPTY preset fixture (the shipped one now holds example values, see preset.test.js)
import { createEmptySettings, applyTable, getTable, linksReport, removeRow, validateSettings } from '../../src/designer/model.js';
import { clearMark, exampleCount, hasExample } from '../../src/designer/example.js';
import { applyAllExamples, presetHasContent, resetAllToPreset, resetTableToPreset } from '../../src/designer/preset.js';
import { importTableCsv, parseSettingsJson, settingsToJson, tableToCsv, allTablesCsv } from '../../src/designer/io.js';
import { loadPreset, seedDesignerFromPreset } from '../../src/designer/seed.js';
import { createMemoryDesignerStore } from '../../src/storage/index.js';
import { scoreActivityUnits } from '../../src/designer/evaluate.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { buildResultCards } from '../../src/flow/resultCards.js';
import { activityScoreExampleNote } from '../../src/counselor/data.js';
import { session } from '../counselor/data.test.js';

afterEach(() => setActiveDesigner(null));
const clone = (v) => JSON.parse(JSON.stringify(v));

// fixture: a starter document (the real preset is EMPTY; these numbers exist only here)
const STARTER = {
  format: 'audhat-designer-settings', allExamples: true, schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '',
  activityScoreWeights: { song_word: { correct: 10, errors: { OMI: 2, LAT: 5 } } },
  activityElementLinks: { song_word: { sustained: 0.7, selective: 0.3 } },
  tagThresholds: { voice_reaction: { 'windows.hitEndMs': 900 } },
  personalization: { rankRatios: [6, 5, 4, 3, 3], activitiesPerDay: 3 },
};
const songUnits = [{ id: 'a', tags: ['HIT'], measures: {}, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }];

describe('an EMPTY preset and changes nothing', () => {
  it('has no number, no marker, no personalization value', () => {
    const { settings, errors } = loadPreset(preset);
    expect(errors).toEqual([]);
    expect(presetHasContent(settings)).toBe(false);
    expect(exampleCount(settings)).toBe(0);
  });
  it('seeding with the empty preset stores nothing (no version 1): behavior is as before', async () => {
    const store = createMemoryDesignerStore();
    expect(await seedDesignerFromPreset(store, preset)).toMatchObject({ seeded: false, reason: 'preset_empty' });
    expect(await store.listDesignerSettings()).toEqual([]);
    expect(await store.getActiveDesignerSettings()).toBe(null);
  });
  it('parity: scores, cards and tables are identical with the empty preset document laid in and without it', () => {
    const plain = createEmptySettings();
    const withPreset = loadPreset(preset).settings;
    expect(scoreActivityUnits(songUnits, 'song_word', { designer: withPreset })).toEqual(scoreActivityUnits(songUnits, 'song_word', { designer: plain }));
    expect(scoreActivityUnits(songUnits, 'song_word', { designer: withPreset })).toEqual(scoreActivityUnits(songUnits, 'song_word', { designer: null }));
    for (const f of allTablesCsv(plain)) expect(allTablesCsv(withPreset).find((x) => x.filename === f.filename)?.text).toBe(f.text);
    expect(validateSettings(withPreset).errors).toEqual([]);
  });
  it('result cards and counselor lines carry no example note without example values', () => {
    const rec = session({ id: 'w1', activityId: 'song_word', data: { units: songUnits } });
    setActiveDesigner(applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 10, OMI: 2, LAT: 5 } } }));
    expect(activityScoreExampleNote(rec, { useProvisional: false })).toBe('');
    const [card] = buildResultCards([{ activityId: 'song_word', name: 'x', status: 'completed', sessionId: 'sess-1' }], new Map([['sess-1', { ...rec, sessionId: 'sess-1' }]]), { useProvisional: false });
    expect(card.example).toBeUndefined(); expect(card.note).toBeUndefined();
  });
});

describe('markers', () => {
  it('applyTable: an edited cell loses its marker, an untouched one keeps it, blank never carries one', () => {
    let s = applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 10, OMI: 2 } }, marks: { song_word: { correct: true, OMI: true } } });
    expect(getTable(s, 'activityScoreWeights').marks).toEqual({ song_word: { correct: true, OMI: true } });
    s = applyTable(s, 'activityScoreWeights', { cells: { song_word: { correct: 10, OMI: 3 } } }); // OMI changed, correct not
    expect(getTable(s, 'activityScoreWeights').marks).toEqual({ song_word: { correct: true } });
    s = applyTable(s, 'activityScoreWeights', { cells: { song_word: { correct: null, OMI: 3 } } }); // blanked
    expect(exampleCount(s)).toBe(0); expect(s.exampleCells).toBeUndefined();
    expect(clearMark(applyTable(createEmptySettings(), 'activityScoreWeights', { cells: { song_word: { correct: 1 } }, marks: { song_word: { correct: true } } }), 'activityScoreWeights', 'song_word', 'correct').exampleCells).toBeUndefined();
  });
  it('removing a row removes its markers', () => {
    let s = createEmptySettings();
    s = { ...s, calcValueMaps: { song_word: { v1: { type: 'count', num: { HIT: 1 }, den: {} } } } };
    s = applyTable(s, 'calcValueMaps/song_word/num', { cells: { v1: { HIT: 1 } }, marks: { v1: { HIT: true } } });
    expect(exampleCount(s)).toBe(1);
    expect(exampleCount(removeRow(s, 'calcValueMaps', 'song_word', 'v1'))).toBe(0);
  });
  it('hasExample says where an example value may have contributed', () => {
    const s = loadPreset(STARTER).settings;
    expect(hasExample(s, 'song_word', 'score')).toBe(true);
    expect(hasExample(s, 'dictation', 'score')).toBe(false);
    expect(hasExample(s, 'voice_reaction', 'score')).toBe(true); // a marked threshold changes how its units are tagged
    expect(hasExample(s, 'song_word', 'element')).toBe(true); // marked link row
    expect(hasExample(s)).toBe(true);
    expect(hasExample(createEmptySettings())).toBe(false);
  });
  it('the note shows on the result card and the counselor line only when an example value is used', () => {
    const rec = session({ id: 'w1', activityId: 'song_word', data: { units: songUnits } });
    const plan = [{ activityId: 'song_word', name: '노래', status: 'completed', sessionId: 'sess-1' }];
    const recs = new Map([['sess-1', { ...rec, sessionId: 'sess-1' }]]);
    const s = loadPreset(STARTER).settings;
    setActiveDesigner(s);
    expect(buildResultCards(plan, recs, { useProvisional: false })[0]).toMatchObject({ text: '60점', example: true, note: '예시 가중치로 계산됨' });
    expect(activityScoreExampleNote(rec, { useProvisional: false })).toBe(' (예시 가중치로 계산됨)');
    // edit the marked cells -> no note any more
    const edited = applyTable(s, 'activityScoreWeights', { cells: { song_word: { correct: 10, OMI: 2, LAT: 5 } }, marks: {} }); // the designer confirms the numbers by typing them (UI passes the markers minus the edited cells)
    setActiveDesigner(edited);
    expect(exampleCount(edited, 'activityScoreWeights')).toBe(0);
    expect(buildResultCards(plan, recs, { useProvisional: false })[0].example).toBeUndefined();
  });
});

describe('import / export keep the markers', () => {
  it('JSON: exampleCells and personalization survive export -> import', () => {
    const s = loadPreset(STARTER).settings;
    expect(exampleCount(s)).toBeGreaterThan(0);
    const back = parseSettingsJson(settingsToJson(s));
    expect(back.errors).toEqual([]);
    expect(back.settings.exampleCells).toEqual(s.exampleCells);
    expect(back.settings.personalization).toEqual(s.personalization);
  });
  it('CSV: a star after the number marks an example and round-trips; a plain number clears the marker', () => {
    const s = loadPreset(STARTER).settings;
    const text = tableToCsv(getTable(s, 'activityScoreWeights'));
    const song = text.split('\r\n').find((l) => l.startsWith('song_word,'));
    expect(song).toContain('10*'); expect(song).toContain('5*');
    const fresh = importTableCsv(createEmptySettings(), text).settings;
    expect(getTable(fresh, 'activityScoreWeights').marks).toEqual(getTable(s, 'activityScoreWeights').marks);
    expect(getTable(fresh, 'activityScoreWeights').cells.song_word.correct).toBe(10);
    const plain = text.replace('10*', '10');
    const imp = importTableCsv(fresh, plain).settings;
    expect(getTable(imp, 'activityScoreWeights').marks.song_word.correct).toBeUndefined();
    expect(getTable(imp, 'activityScoreWeights').marks.song_word.OMI).toBe(true);
    expect(() => importTableCsv(fresh, text.replace('10*', '*'))).toThrow();
  });
  it('a preset file in the export format loads through the normal JSON import (allExamples marks every number)', () => {
    const r = parseSettingsJson(JSON.stringify(STARTER));
    expect(r.errors).toEqual([]);
    expect(r.settings.allExamples).toBeUndefined();
    expect(r.settings.exampleCells.activityScoreWeights.song_word).toEqual({ correct: true, OMI: true, LAT: true });
    expect(r.settings.exampleCells.personalization.rankRatios.value).toBe(true);
    expect(applyAllExamples(createEmptySettings())).toEqual(createEmptySettings());
  });
  it('a malformed marker block is refused', () => {
    expect(parseSettingsJson(JSON.stringify({ schemaVersion: 1, exampleCells: [] })).settings).toBe(null);
    expect(parseSettingsJson(JSON.stringify({ schemaVersion: 1, exampleCells: { activityScoreWeights: { song_word: { correct: 'yes' } } } })).settings).toBe(null);
  });
});

describe('seeding and reset', () => {
  it('first run: the preset becomes version 1 (all numbers are examples); a second run changes nothing', async () => {
    const store = createMemoryDesignerStore();
    const r = await seedDesignerFromPreset(store, STARTER);
    expect(r.seeded).toBe(true); expect(r.saved.settingsVersion).toBe(1);
    expect(exampleCount(r.saved)).toBe(8);
    expect(await seedDesignerFromPreset(store, STARTER)).toMatchObject({ seeded: false, reason: 'already_has_versions' });
    expect((await store.listDesignerSettings()).length).toBe(1);
  });
  it('seeding never overwrites designer work', async () => {
    const store = createMemoryDesignerStore();
    await store.saveDesignerSettings({ ...createEmptySettings(), note: 'mine' });
    expect((await seedDesignerFromPreset(store, STARTER)).seeded).toBe(false);
  });
  it('reset one table / the whole document to the preset creates NEW versions and keeps the history', async () => {
    const store = createMemoryDesignerStore();
    const pre = loadPreset(STARTER).settings;
    await seedDesignerFromPreset(store, STARTER);
    // the designer edits a starter cell and a link cell
    let doc = await store.getActiveDesignerSettings();
    doc = applyTable(doc, 'activityScoreWeights', { cells: { song_word: { correct: 99, OMI: 2, LAT: 5 } } });
    doc = applyTable(doc, 'activityElementLinks', { cells: { song_word: { sustained: 0.5 } } });
    const v2 = await store.saveDesignerSettings({ ...doc, note: 'edit' });
    expect(v2.settingsVersion).toBe(2); expect(getTable(v2, 'activityScoreWeights').marks.song_word.correct).toBeUndefined();
    // reset ONE table
    const afterTable = resetTableToPreset(v2, pre, 'activityScoreWeights');
    expect(getTable(afterTable, 'activityScoreWeights').cells.song_word.correct).toBe(10);
    expect(getTable(afterTable, 'activityScoreWeights').marks.song_word.correct).toBe(true);
    expect(afterTable.activityElementLinks.song_word.sustained).toBe(0.5); // other tables untouched
    const v3 = await store.saveDesignerSettings({ ...afterTable, note: 'reset table' });
    // reset EVERYTHING
    const v4 = await store.saveDesignerSettings({ ...resetAllToPreset(v3, pre), note: 'reset all' });
    expect(v4.settingsVersion).toBe(4); expect(v4.activityElementLinks.song_word.sustained).toBe(0.7);
    expect(exampleCount(v4)).toBe(exampleCount(pre));
    const list = await store.listDesignerSettings();
    expect(list.map((x) => x.settingsVersion)).toEqual([1, 2, 3, 4]); // nothing deleted
    expect((await store.getDesignerSettings(2)).activityElementLinks.song_word.sustained).toBe(0.5); // old version intact
  });
  it('resetting a map table clears rows the designer added and restores the preset rows', () => {
    const pre = { ...createEmptySettings(), calcValueMaps: { song_word: { hit: { type: 'count', num: { HIT: 1 }, den: {} } } } };
    let s = { ...createEmptySettings(), calcValueMaps: { song_word: { hit: { type: 'count', num: { HIT: 5 }, den: {} }, mine: { type: 'rate', num: { OMI: 1 }, den: {} } } } };
    s = resetTableToPreset(s, pre, 'calcValueMaps/song_word/num');
    expect(s.calcValueMaps.song_word.hit.num).toEqual({ HIT: 1 });
    expect(s.calcValueMaps.song_word.mine.num).toEqual({});
  });
});

describe('활동–요소 연결 checks', () => {
  const links = (o) => ({ ...createEmptySettings(), activityElementLinks: o });
  it('nothing is reported while the table is empty', () => { expect(linksReport(createEmptySettings()).warnings).toEqual([]); });
  it('row sum, element totals, one-activity elements, no strong element', () => {
    const r = linksReport(links({ song_word: { sustained: 0.7, selective: 0.2 }, dictation: { working_memory: 0.3, inhibition: 0.3, switching: 0.4 } }));
    expect(r.rowSums.song_word).toBe(0.9); expect(r.rowSums.dictation).toBe(1); expect(r.rowSums.voice_reaction).toBe(null);
    expect(r.totals.sustained).toBe(0.7);
    expect(r.warnings.some((w) => w.startsWith('song_word') && w.includes('합이 0.9'))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith('dictation') && w.includes('합'))).toBe(false);
    expect(r.warnings.some((w) => w.startsWith('sustained') && w.includes('하나에만'))).toBe(true);
    const weak = linksReport(links({ song_word: { sustained: 0.3, selective: 0.3, switching: 0.4 } }));
    expect(weak.warnings.some((w) => w.includes('0.4 이상'))).toBe(false);
    const none = linksReport(links({ song_word: { sustained: 0.2, selective: 0.2, switching: 0.2, inhibition: 0.2, working_memory: 0.2 } }));
    expect(none.warnings.some((w) => w.startsWith('song_word') && w.includes('0.4 이상'))).toBe(true);
    expect(validateSettings(links({ song_word: { sustained: 1 } })).warnings.some((w) => w.includes('하나에만'))).toBe(true); // shows in the editor's messages
    expect(validateSettings(links({ song_word: { sustained: 1 } })).errors).toEqual([]); // never blocks saving
  });
});
