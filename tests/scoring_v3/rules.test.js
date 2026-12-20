import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTIVITY_IDS, ELEMENT_IDS, STUB_IDS, UNDECIDED_ITEMS, createDefaultRuleSet, createRuleCache, fingerprint, resolvePeriod, resolvePeriodForRules, PERIOD_PRESETS,
  scoreAll, scoreSession, sessionFromRecord, validateRuleSet,
} from '../../src/scoring_v3/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { fakeRuleSet, sampleUnits, unit } from './helpers.js';

const session = (sessionId, recordedAt, units = sampleUnits()) => ({ activityId: 'song_word', sessionId, recordedAt, units });
// session b: hit rate 1/3 but (1 - omission rate) 2/3, so a change of the element weights really changes its value
const sessions = [session('a', '2026-11-17T10:00:00.000Z'), session('b', '2026-11-18T10:00:00.000Z', [unit('1', ['HIT'], { rt_ms: 400 }), unit('2', ['OMI']), unit('3', ['WRG'])])];

describe('re-scoring principle: raw data is the source, one rule set at a time', () => {
  it('the same raw data and the same rule always give exactly the same result', () => {
    expect(scoreAll(fakeRuleSet(), sessions)).toEqual(scoreAll(fakeRuleSet(), sessions));
  });

  it('changing ONE rule changes every output that depends on it, all together, under one rule fingerprint', () => {
    const before = scoreAll(fakeRuleSet(), sessions);
    const changed = fakeRuleSet();
    changed.activities.song_word.elements.sustained.numerator[0].weight = 7; // hit_rate weight 2 -> 7
    const after = scoreAll(changed, sessions);

    expect(after.ruleFingerprint).not.toBe(before.ruleFingerprint);
    // every session's element value moved...
    for (let i = 0; i < sessions.length; i++) {
      expect(after.perSession[i].result.elements.sustained.value).not.toBeCloseTo(before.perSession[i].result.elements.sustained.value, 6);
    }
    // ...and so did the aggregated value, consistent with the per-session values under the NEW rule
    const mean = after.perSession.reduce((s, p) => s + p.result.elements.sustained.value, 0) / after.perSession.length;
    expect(after.aggregated.elements.sustained.value).toBeCloseTo(mean, 12);
    // things that do not depend on the changed rule did not move
    expect(after.aggregated.indicators).toEqual(before.aggregated.indicators);
    expect(after.aggregated.activityScores).toEqual(before.aggregated.activityScores);
  });

  it('a changed activity-score weight changes the activity score of every session at once', () => {
    const changed = fakeRuleSet({}, { activityScore: { tagWeights: { HIT: 1, LAT: 0.5, WRG: 0, OMI: 0.25, COM: 0 } } }); // OMI 0 -> 0.25: omissions lose less
    const before = scoreAll(fakeRuleSet(), sessions);
    const after = scoreAll(changed, sessions);
    for (let i = 0; i < sessions.length; i++) {
      expect(after.perSession[i].result.activityScore.value).toBeGreaterThan(before.perSession[i].result.activityScore.value);
    }
    expect(after.aggregated.activityScores.song_word.value).toBeGreaterThan(before.aggregated.activityScores.song_word.value);
  });

  it('a changed global setting (overlap rule, unit floor) is a rule change too', () => {
    const cumulative = scoreAll(fakeRuleSet(), sessions); // default: deductions are added
    const highest = scoreAll(fakeRuleSet({ settings: { overlapRule: 'max' } }), sessions);
    expect(highest.ruleFingerprint).not.toBe(cumulative.ruleFingerprint);
    expect(highest.perSession[0].result.activityScore.value).toBeGreaterThan(cumulative.perSession[0].result.activityScore.value);
    const floored = scoreAll(fakeRuleSet({ settings: { activityScoreUnitFloor: true } }), sessions);
    expect(floored.ruleFingerprint).not.toBe(cumulative.ruleFingerprint);
    expect(floored.perSession[0].result.activityScore.value).toBeGreaterThan(cumulative.perSession[0].result.activityScore.value); // the WRG+LAT unit loses 1 instead of 1.5
  });

  it('nothing is stored from a calculation: scoring does not change the raw sessions', () => {
    const snapshot = JSON.stringify(sessions);
    scoreAll(fakeRuleSet(), sessions);
    expect(JSON.stringify(sessions)).toBe(snapshot);
  });
});

describe('cache keyed by the rule (content fingerprint)', () => {
  it('reuses results for the same rule and the same raw data', () => {
    const cache = createRuleCache();
    scoreAll(fakeRuleSet(), sessions, { cache });
    expect(cache.stats).toEqual({ hits: 0, misses: 2 });
    const again = scoreAll(fakeRuleSet(), sessions, { cache });
    expect(cache.stats).toEqual({ hits: 2, misses: 2 });
    expect(again).toEqual(scoreAll(fakeRuleSet(), sessions)); // cached == fresh
  });

  it('a changed rule can never hit an old entry, even if the version label is unchanged', () => {
    const cache = createRuleCache();
    const first = scoreAll(fakeRuleSet(), sessions, { cache });
    const changed = fakeRuleSet();
    changed.activities.song_word.elements.sustained.numerator[0].weight = 7; // same version label 'test-1'
    const second = scoreAll(changed, sessions, { cache });
    expect(cache.stats.hits).toBe(0);
    expect(second.perSession[0].result.elements.sustained.value).not.toBeCloseTo(first.perSession[0].result.elements.sustained.value, 6);
  });

  it('changed raw data is recomputed under the same rule', () => {
    const cache = createRuleCache();
    scoreAll(fakeRuleSet(), sessions, { cache });
    const edited = [sessions[0], session('b', sessions[1].recordedAt, [unit('1', ['OMI']), unit('2', ['OMI'])])];
    const r = scoreAll(fakeRuleSet(), edited, { cache });
    expect(cache.stats.hits).toBe(1); // session a reused, session b recomputed
    expect(r.perSession[1].result.indicators.hit_rate.value).toBe(0);
  });

  it('fingerprint is stable, ignores key order, and changes with any content change', () => {
    expect(fingerprint({ a: 1, b: [1, 2] })).toBe(fingerprint({ b: [1, 2], a: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
    expect(fingerprint({ a: [1, 2] })).not.toBe(fingerprint({ a: [2, 1] }));
  });
});

describe('period selection through scoreAll', () => {
  it('only sessions inside the chosen period count in the aggregate; per-session results are always listed', () => {
    const day = scoreAll(fakeRuleSet(), sessions, { period: resolvePeriod(PERIOD_PRESETS.day, '2026-11-18T12:00:00.000Z') });
    expect(day.perSession).toHaveLength(2);
    expect(day.aggregated.sessions).toBe(1);
    const two = scoreAll(fakeRuleSet(), sessions, { period: resolvePeriod(PERIOD_PRESETS.twoDays, '2026-11-18T12:00:00.000Z') });
    expect(two.aggregated.sessions).toBe(2);
    expect(scoreAll(fakeRuleSet(), sessions).aggregated.sessions).toBe(2); // no period = all sessions
  });
});

describe('day boundary comes from the rule set settings (default: Korea time)', () => {
  it('resolvePeriodForRules uses settings.utcOffsetMinutes; unset means 540 (Korea), 0 means UTC', () => {
    const anchor = '2026-11-18T20:00:00.000Z';
    expect(resolvePeriodForRules(fakeRuleSet(), PERIOD_PRESETS.day, anchor)).toMatchObject({ from: '2026-11-18T15:00:00.000Z', to: '2026-11-19T14:59:59.999Z' });
    expect(resolvePeriodForRules(createDefaultRuleSet(), PERIOD_PRESETS.day, anchor).from).toBe('2026-11-18T15:00:00.000Z');
    expect(resolvePeriodForRules(fakeRuleSet({ settings: { utcOffsetMinutes: 0 } }), PERIOD_PRESETS.day, anchor)).toMatchObject({ from: '2026-11-18T00:00:00.000Z', to: '2026-11-18T23:59:59.999Z' });
  });

  it('a session at 23:30 Korea time on the 18th counts for the Korean 18th, not the 19th', () => {
    const late = session('late', '2026-11-18T14:30:00.000Z'); // 23:30 KST on the 18th
    const day18 = resolvePeriodForRules(fakeRuleSet(), PERIOD_PRESETS.day, '2026-11-18T03:00:00.000Z'); // noon KST on the 18th
    const day19 = resolvePeriodForRules(fakeRuleSet(), PERIOD_PRESETS.day, '2026-11-19T03:00:00.000Z');
    expect(scoreAll(fakeRuleSet(), [late], { period: day18 }).aggregated.sessions).toBe(1);
    expect(scoreAll(fakeRuleSet(), [late], { period: day19 }).aggregated.sessions).toBe(0);
  });
});

describe('storage boundary: the caller reads records and passes data in', () => {
  it('records saved through the storage interface can be scored; scoring_v3 itself never touches storage', async () => {
    const storage = createMemoryStorage();
    for (const s of sessions) {
      await storage.saveRecord({ userId: 'test-user-1', activityId: s.activityId, sessionId: s.sessionId, kind: 'session', recordedAt: s.recordedAt, data: { units: s.units } });
    }
    const records = await storage.getRecords({ userId: 'test-user-1', kind: 'session' });
    const fromStorage = scoreAll(fakeRuleSet(), records.map(sessionFromRecord));
    expect(fromStorage.perSession.map((p) => p.sessionId)).toEqual(['a', 'b']);
    expect(fromStorage.perSession[0].result).toEqual(scoreAll(fakeRuleSet(), sessions).perSession[0].result);
  });

  it('sessionFromRecord rejects records without data.units', () => {
    expect(() => sessionFromRecord({ activityId: 'song_word', recordedAt: '2026-11-18T10:00:00.000Z', data: {} })).toThrow(TypeError);
  });
});

describe('real default rule set: no connection weights anywhere', () => {
  const rules = createDefaultRuleSet();

  const collectKeys = (value, key, out = []) => {
    if (Array.isArray(value)) value.forEach((v) => collectKeys(v, key, out));
    else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        if (k === key) out.push(v);
        collectKeys(v, key, out);
      }
    }
    return out;
  };

  it('has an entry for every activity, all connection lists empty', () => {
    expect(Object.keys(rules.activities).sort()).toEqual([...ACTIVITY_IDS].sort());
    for (const def of Object.values(rules.activities)) {
      expect(def.values).toEqual({});
      expect(def.indicators).toEqual({});
      expect(def.elements).toEqual({});
    }
    expect(collectKeys(rules, 'weight')).toEqual([]);
    expect(validateRuleSet(rules)).toEqual([]);
  });

  it('even the activity-score tag weights are all 0 (the correct weight comes from the designer window)', () => {
    for (const def of Object.values(rules.activities)) {
      const weights = Object.values(def.activityScore.tagWeights);
      expect(weights.length).toBeGreaterThan(0);
      expect(weights.every((w) => w === 0)).toBe(true);
    }
  });

  it('scoring with it gives "unset" for every element (가중치 미설정), never a number', () => {
    for (const id of ACTIVITY_IDS) {
      const r = scoreSession(rules, { activityId: id, sessionId: 's', recordedAt: '2026-11-18T10:00:00.000Z', units: sampleUnits() });
      expect(Object.values(r.elements).map((e) => e.status)).toEqual(Array(6).fill('unset'));
      expect(r.indicators).toEqual({});
      expect(r.activityScore).toMatchObject({ status: 'unset', value: null }); // "weights not set" by default
    }
    const all = scoreAll(rules, sessions);
    expect(Object.values(all.aggregated.elements).map((e) => e.status)).toEqual(Array(6).fill('unset'));
  });

  it('keeps the settings the brief marks undecided at their neutral defaults', () => {
    expect(rules.settings.rtElementId).toBeNull();
    expect(rules.settings.overlapRule).toBe('sum'); // cumulative deductions; min / max / mean are optional and off
    expect(rules.settings.activityScoreUnitFloor).toBe(false); // per-unit floor is OFF
    expect(rules.settings.utcOffsetMinutes).toBe(540); // Korea time
    expect(rules.settings.missingValue).toBe('insufficient');
  });

  it('the real src/config weights are still all 0 (untouched by v3)', () => {
    const w = JSON.parse(readFileSync('src/config/construct_weights.json', 'utf-8')).weights;
    const nonZero = Object.values(w).flatMap((a) => Object.values(a).flatMap((r) => Object.values(r))).filter((v) => v !== 0);
    expect(nonZero).toEqual([]);
  });
});

describe('rule set checks', () => {
  it('reports a missing version, bad settings, unknown or mismatching activities', () => {
    expect(validateRuleSet({ settings: {}, activities: {} })).toEqual(['rule set needs a version label']);
    const errors = validateRuleSet({ version: 'x', settings: { overlapRule: 'median', missingValue: 'guess', activityScoreUnitFloor: 'yes', rtElementId: 'nope', utcOffsetMinutes: 'a' }, activities: { nope: {}, song_word: { activityId: 'recall_answer' } } }).join(' | ');
    expect(errors).toMatch(/overlapRule/);
    expect(errors).toMatch(/missingValue/);
    expect(errors).toMatch(/activityScoreUnitFloor/);
    expect(errors).toMatch(/rtElementId/);
    expect(errors).toMatch(/utcOffsetMinutes/);
    expect(errors).toMatch(/unknown activity "nope"/);
    expect(errors).toMatch(/definition.activityId must be "song_word"/);
  });

  it('scoreSession throws for an invalid rule set and for an unknown activity', () => {
    expect(() => scoreSession({ activities: {} }, sessions[0])).toThrow(/invalid rule set/);
    expect(() => scoreSession(fakeRuleSet(), { ...sessions[0], activityId: 'nope' })).toThrow(/unknown activity/);
  });

  it('an activity without a definition is scored with an empty one (all elements unset)', () => {
    const r = scoreSession(fakeRuleSet(), { activityId: 'recall_answer', sessionId: 'x', recordedAt: '2026-11-18T10:00:00.000Z', units: [unit('1', ['COR'])] });
    expect(r.activityScore).toMatchObject({ status: 'unset', value: null }); // an empty definition has no activity-score weights
    expect(Object.values(r.elements).every((e) => e.status === 'unset')).toBe(true);
  });
});

describe('UNDECIDED items are listed, not decided', () => {
  it('lists the four stubs, the connections, the RT element and the time-aggregation details', () => {
    const ids = UNDECIDED_ITEMS.map((i) => i.id);
    for (const stub of STUB_IDS) expect(ids).toContain(stub);
    for (const id of ['activity_element_connections', 'rt_element', 'time_weights', 'missing_days', 'overlap_rule']) expect(ids).toContain(id);
  });

  it('also lists the provisional activity-score settings and the element-name mismatch', () => {
    const byId = Object.fromEntries(UNDECIDED_ITEMS.map((i) => [i.id, i]));
    expect(byId.overlap_rule.note).toMatch(/PROVISIONAL/);
    expect(byId.activity_score_unit_floor.note).toMatch(/PROVISIONAL.*OFF/);
    expect(byId.element_names.note).toMatch(/NAMING MISMATCH/);
    expect(byId.element_names.where).toMatch(/constructs\.json/);
    expect(byId.code_definitions.note).toMatch(/CRJ, CRY, MUL, ADI/);
  });

  it('there are still 6 elements to connect to', () => {
    expect(ELEMENT_IDS).toHaveLength(6);
  });
});

describe('scoring_v3 is a pure module', () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const files = walk('src/scoring_v3').filter((f) => f.endsWith('.js'));

  it('imports only its own files and the pure helpers in src/core/scoring/util.js', () => {
    for (const file of files) {
      const imports = [...readFileSync(file, 'utf-8').matchAll(/^\s*(?:import|export)\b[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
      for (const spec of imports) {
        expect(spec.startsWith('./') || spec === '../core/scoring/util.js', `${file} imports ${spec}`).toBe(true);
      }
    }
  });

  it('only the pure helpers fmean, median, stdev are used from util.js', () => {
    const used = files.flatMap((f) => [...readFileSync(f, 'utf-8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/core\/scoring\/util\.js'/g)].flatMap((m) => m[1].split(',').map((s) => s.trim())));
    expect([...new Set(used)].sort()).toEqual(['fmean', 'median', 'stdev']);
  });

  it('never uses storage or network APIs, a clock, or randomness', () => {
    const forbidden = /\b(indexedDB|localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon)\b|\bfetch\s*\(|Date\.now|new Date\(\)|Math\.random|performance\.now|\bimport\s*\(/;
    for (const file of files) {
      const code = readFileSync(file, 'utf-8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      expect(code, file).not.toMatch(forbidden);
    }
  });

  it('keeps two banned words out of the code and tests (the words are built from pieces so this file does not contain them)', () => {
    const banned = [['구', '인'].join(''), ['I', 'R', 'B'].join('')];
    for (const file of [...files, ...walk('src/storage'), ...walk('tests/scoring_v3'), ...walk('tests/storage')]) {
      const text = readFileSync(file, 'utf-8');
      for (const word of banned) expect(text.includes(word), `${file} contains a banned word`).toBe(false);
    }
  });
});
