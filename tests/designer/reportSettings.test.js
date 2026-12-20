// B2b: report settings (settings.report) — defaults, validation, versioned compare, server store save/activate split.
import { describe, expect, it } from 'vitest';
import { createEmptySettings, validateSettings } from '../../src/designer/model.js';
import { diffSettings, parseSettingsJson } from '../../src/designer/io.js';
import { DEFAULT_MIN_ITEMS, DEFAULT_PAIRS, minItemCountError, reportSettingsOf, validateReportSettings } from '../../src/designer/reportSettings.js';
import { pairsOf } from '../../src/report/buildReport.js';
import { createServerDesignerStore } from '../../src/storage/serverDesignerStore.js';

describe('reportSettingsOf', () => {
  it('empty = the provisional defaults (both pairs and threshold flagged)', () => {
    const r = reportSettingsOf(createEmptySettings());
    expect(r.pairs.map((p) => [p.left, p.right])).toEqual([['cheongbaek_flags', 'instruction_key'], ['listening_in_noise', 'recall_answer']]);
    expect(r).toMatchObject({ pairsProvisional: true, gapProvisional: true, gapThreshold: 0.15 });
    expect(DEFAULT_PAIRS).toHaveLength(2);
  });
  it('set values win and are no longer provisional; the report uses the same values', () => {
    const s = { ...createEmptySettings(), report: { pairs: [{ id: 'p', left: 'song_word', right: 'dictation' }], gapThreshold: 0.2 } };
    expect(reportSettingsOf(s)).toMatchObject({ pairsProvisional: false, gapProvisional: false, gapThreshold: 0.2 });
    const used = pairsOf(s);
    expect(used.pairs.map((p) => [p.left, p.right])).toEqual([['song_word', 'dictation']]);
    expect(used.gapThreshold).toBe(0.2);
  });
});

describe('validation', () => {
  it('accepts a good block and an absent one; rejects bad ones with messages', () => {
    expect(validateReportSettings(undefined)).toEqual([]);
    expect(validateReportSettings({ pairs: [{ id: 'a', left: 'song_word', right: 'dictation' }], gapThreshold: 0.1 })).toEqual([]);
    expect(validateReportSettings({ gapThreshold: 0 })).toHaveLength(1);
    expect(validateReportSettings({ gapThreshold: 1.5 })).toHaveLength(1);
    expect(validateReportSettings({ pairs: [{ left: 'song_word', right: 'song_word' }] })).toHaveLength(1);
    expect(validateReportSettings({ pairs: [{ left: 'nope', right: 'dictation' }] })).toHaveLength(1);
    expect(validateReportSettings({ pairs: [{ id: 'x', left: 'song_word', right: 'dictation' }, { id: 'x', left: 'song_word', right: 'recall_answer' }] })).toHaveLength(1);
    expect(validateReportSettings({ other: 1 })).toHaveLength(1);
    expect(validateReportSettings([])).toHaveLength(1);
  });
  it('the whole-document validator reports them, and an import keeps the block (JSON round trip)', () => {
    const s = { ...createEmptySettings(), report: { gapThreshold: 5 } };
    expect(validateSettings(s).errors.join(' ')).toContain('report.gapThreshold');
    const ok = { ...createEmptySettings(), report: { pairs: [{ id: 'a', left: 'song_word', right: 'dictation' }], gapThreshold: 0.25 } };
    const parsed = parseSettingsJson(JSON.stringify(ok));
    expect(parsed.errors).toEqual([]);
    expect(parsed.settings.report).toEqual(ok.report);
  });
});

describe('version compare', () => {
  it('lists changes of report / resultVisibility / personalization next to the cells; identical documents differ in nothing', () => {
    const a = createEmptySettings(); const b = { ...createEmptySettings(), report: { gapThreshold: 0.2, pairs: [{ id: 'a', left: 'song_word', right: 'dictation' }] }, resultVisibility: { trend: true } };
    expect(diffSettings(a, a)).toEqual([]);
    const d = diffSettings(a, b).filter((x) => ['report', 'resultVisibility'].includes(x.table));
    expect(d.map((x) => [x.table, x.row, x.before, x.after])).toEqual(expect.arrayContaining([['report', 'gapThreshold', null, '0.2'], ['resultVisibility', 'trend', null, 'true']]));
    expect(d.some((x) => x.table === 'report' && x.row === 'pairs')).toBe(true);
  });
});

describe('server designer store: save vs activate', () => {
  const fakeApi = () => {
    const calls = []; const versions = []; let active = null;
    const res = (body, status = 200) => ({ status, ok: status < 300, body });
    return { calls, get: async (p) => { calls.push(['GET', p]); if (p === '/settings/versions') return res({ versions: versions.map((v) => ({ version: v.version, savedAt: 't', note: v.note, active: v.version === active, authorCode: 'D-0001' })) }); const m = /\/(\d+)$/.exec(p); return res({ document: { ...versions[m[1] - 1].document } }); },
      post: async (p, b) => { calls.push(['POST', p]); if (p === '/settings/versions') { versions.push({ version: versions.length + 1, note: b.note, document: b.document }); return res({ version: versions.length }, 201); } const m = /\/(\d+)\/activate$/.exec(p); active = Number(m[1]); return res({ version: active, active: true }); } };
  };
  it('saveDesignerSettings(doc, {activate:false}) never calls activate; the default still does; list carries the author code', async () => {
    const api = fakeApi(); const store = createServerDesignerStore({ api });
    await store.saveDesignerSettings({ ...createEmptySettings(), note: 'a' }, { activate: false });
    expect(api.calls.some((c) => c[1].endsWith('/activate'))).toBe(false);
    expect((await store.listDesignerSettings())[0]).toMatchObject({ settingsVersion: 1, active: false, authorCode: 'D-0001' });
    await store.saveDesignerSettings({ ...createEmptySettings(), note: 'b' });
    expect(api.calls.filter((c) => c[1].endsWith('/activate'))).toHaveLength(1);
    await store.activateDesignerSettings(1);
    expect((await store.listDesignerSettings()).map((v) => v.active)).toEqual([true, false]);
  });
});

describe('report.minItemCount (문항 수 경고 기준): additive, validated, never clamped', () => {
  it('an old document without the field resolves to the default (10) and is flagged provisional; nothing is rewritten', () => {
    const old = { ...createEmptySettings(), report: { gapThreshold: 0.2 } };
    const before = JSON.stringify(old);
    expect(DEFAULT_MIN_ITEMS).toBe(10);
    expect(reportSettingsOf(old)).toMatchObject({ minItemCount: 10, minItemProvisional: true, gapThreshold: 0.2 });
    expect(reportSettingsOf(createEmptySettings())).toMatchObject({ minItemCount: 10, minItemProvisional: true });
    expect(JSON.stringify(old)).toBe(before);
    expect(validateSettings(old).errors).toEqual([]);
  });
  it('a set value wins and is no longer provisional', () => {
    expect(reportSettingsOf({ ...createEmptySettings(), report: { minItemCount: 3 } })).toMatchObject({ minItemCount: 3, minItemProvisional: false });
    expect(reportSettingsOf({ ...createEmptySettings(), report: { minItemCount: 200 } }).minItemCount).toBe(200);
  });
  it('validation: integer 1..200 only, with an inline message and no silent clamping', () => {
    for (const ok of [1, 10, 200, undefined]) expect(validateReportSettings({ minItemCount: ok })).toEqual([]);
    for (const bad of [0, -1, 201, 3.5, '10', null, NaN, Infinity]) {
      const e = validateReportSettings({ minItemCount: bad });
      expect(e).toHaveLength(1); expect(e[0]).toContain('report.minItemCount');
      expect(minItemCountError(bad)).not.toBe('');
    }
    expect(minItemCountError(201)).toContain('1~200');
    // an invalid stored value never leaks into the screens: the default is used
    expect(reportSettingsOf({ ...createEmptySettings(), report: { minItemCount: 999 } }).minItemCount).toBe(10);
    expect(validateSettings({ ...createEmptySettings(), report: { minItemCount: 0 } }).errors.length).toBeGreaterThan(0);
  });
  it('the version compare shows a changed minItemCount', () => {
    const a = { ...createEmptySettings(), report: { gapThreshold: 0.2 } }; const b = { ...a, report: { gapThreshold: 0.2, minItemCount: 12 } };
    expect(diffSettings(a, b)).toContainEqual({ table: 'report', row: 'minItemCount', col: '', before: null, after: '12' });
  });
  it('survives a JSON export / import round trip', () => {
    const s = { ...createEmptySettings(), report: { minItemCount: 15 } };
    expect(parseSettingsJson(JSON.stringify(s)).report?.minItemCount ?? parseSettingsJson(JSON.stringify(s)).settings?.report?.minItemCount).toBe(15);
  });
});

