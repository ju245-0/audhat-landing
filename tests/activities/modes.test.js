import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import behaviors from '../../src/config/modeBehaviors.json';
import * as codes from '../../src/config/modeCodes.js';
import budget from '../../src/config/activityTimeBudget.json';
import {
  MODES, behaviorsFor, extraTrialsOnPreference, instructionKeyExampleFor, modeForCode, userIdFor, validateParticipantCode,
} from '../../src/modes/modes.js';
import { createPersonalizationStub, itemsForActivity } from '../../src/modes/personalization.js';
import { createSettingsModel, shortfallMessage } from '../../src/modes/testSettings.js';
import { createSessionControls } from '../../src/modes/sessionControls.js';
import { abortableWait, createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { selectRecordsForAggregation } from '../../src/records/select.js';
import { fakeAudioContext, fakeClock, fakeTarget } from './fakes.js';

describe('codes and user ids', () => {
  it('codes are 0000 / 0001 / 0002 and live in one config file', () => {
    expect([codes.TEST_MODE_CODE, codes.DEMO_MODE_CODE, codes.CHECK_MODE_CODE]).toEqual(['0000', '0001', '0002']);
    expect(modeForCode('0000')).toBe('test');
    expect(modeForCode(' 0001 ')).toBe('demo');
    expect(modeForCode('0002')).toBe('check');
  });
  it('a wrong code is not a mode', () => {
    for (const bad of ['', '0003', '000', 'abcd', null, undefined, 0, '00000']) expect(modeForCode(bad), String(bad)).toBeNull();
  });
  it('fixed ids: TEST, DEMO, CHECK; regular uses the (trimmed) participant code', () => {
    expect(userIdFor('test')).toBe('TEST');
    expect(userIdFor('demo', 'ignored')).toBe('DEMO');
    expect(userIdFor('check')).toBe('CHECK');
    expect(userIdFor('regular', '  P-001 ')).toBe('P-001');
    expect(() => userIdFor('regular', '   ')).toThrow(TypeError);
    expect(() => userIdFor('regular', 'x'.repeat(65))).toThrow(TypeError);
    expect(() => userIdFor('weird')).toThrow(TypeError);
  });
  it('participant code rules match the storage rules', () => {
    expect(validateParticipantCode('A').ok).toBe(true);
    expect(validateParticipantCode('x'.repeat(64)).ok).toBe(true);
    expect(validateParticipantCode('').ok).toBe(false);
    expect(validateParticipantCode(5).ok).toBe(false);
    expect(MODES).toEqual(['regular', 'test', 'demo', 'check']);
  });
});

describe('behavior flags (one small flag per behavior and mode)', () => {
  it('regular: no settings screen, no skip, no records panel, no abort, no judgment panel', () => {
    expect(behaviorsFor('regular')).toMatchObject({ settingsScreen: false, skipButton: false, recordsPanel: false, abortAllowed: false, judgmentPanel: false, checkNotes: false });
  });
  it('test and demo: settings screen, skip, records, abort; no judgment panel; banner full vs corner', () => {
    for (const mode of ['test', 'demo']) {
      expect(behaviorsFor(mode)).toMatchObject({ settingsScreen: true, skipButton: true, recordsPanel: true, abortAllowed: true, judgmentPanel: false, checkNotes: false });
    }
    expect(behaviorsFor('test').banner).toBe('full');
    expect(behaviorsFor('demo').banner).toBe('corner');
  });
  it('check: one activity, judgment panel and one note; no settings screen', () => {
    expect(behaviorsFor('check')).toMatchObject({ singleActivityPicker: true, judgmentPanel: true, checkNotes: true, settingsScreen: false });
  });
  it('config-only items: extraTrialsOnPreference 0, instruction-key example only in demo, no hotkeys, no per-trial judgment in test', () => {
    expect(extraTrialsOnPreference()).toBe(0);
    expect(instructionKeyExampleFor('demo')).toBe(true);
    for (const m of ['test', 'regular', 'check']) expect(instructionKeyExampleFor(m)).toBe(false);
    expect(JSON.stringify(behaviors)).not.toMatch(/hotkey/i);
    expect(behaviorsFor('test').judgmentPanel).toBe(false);
  });
  it('behaviorsFor returns a frozen copy and rejects unknown modes', () => {
    expect(Object.isFrozen(behaviorsFor('test'))).toBe(true);
    expect(() => behaviorsFor('x')).toThrow(TypeError);
  });
});

describe('personalization stub and the preference hook', () => {
  it('returns a configurable list and reports the choice; unknown choices are refused', async () => {
    const seen = [];
    const p = createPersonalizationStub({ todaysActivities: ['voice_reaction', 'song_word'], onSelected: async (u, a) => seen.push([u, a]) });
    expect(await p.getTodaysActivities('P1')).toEqual(['voice_reaction', 'song_word']);
    await p.onPreferenceSelected('P1', 'song_word');
    expect(seen).toEqual([['P1', 'song_word']]);
    await expect(p.onPreferenceSelected('P1', 'dictation')).rejects.toThrow(RangeError);
  });
  it('extra trials for the preferred activity default to 0; with a config value only the preferred activity changes', () => {
    expect(itemsForActivity(4, 'a', 'a')).toBe(4);
    expect(itemsForActivity(4, 'a', 'a', 1)).toBe(5);
    expect(itemsForActivity(4, 'b', 'a', 1)).toBe(4);
  });
});

describe('test / demo settings model', () => {
  const activities = [{ id: 'voice_reaction', name: '목소리 반응하기' }, { id: 'song_word', name: '노래 속 단어 찾기' }];
  const make = (over = {}) => createSettingsModel({ activities, budget, itemStimulusS: { voice_reaction: 40 }, capacities: { voice_reaction: 6, song_word: 2 }, ...over });

  it('has a checkbox row per activity, nothing selected at first, defaults from the time-budget helper within the pool', () => {
    const m = make();
    expect(m.rows.map((r) => [r.id, r.selected])).toEqual([['voice_reaction', false], ['song_word', false]]);
    const vr = m.rows[0];
    expect(vr.blocks * vr.itemsPerBlock).toBeLessThanOrEqual(6);
    expect(vr.estimatedSeconds).toBeLessThanOrEqual(300);
  });
  it('up / down changes the order; the ends do nothing', () => {
    const m = make();
    m.moveDown('voice_reaction'); expect(m.rows.map((r) => r.id)).toEqual(['song_word', 'voice_reaction']);
    m.moveUp('song_word'); expect(m.rows.map((r) => r.id)).toEqual(['song_word', 'voice_reaction']);
    m.moveUp('voice_reaction'); expect(m.rows.map((r) => r.id)).toEqual(['voice_reaction', 'song_word']);
  });
  it('blocks are limited to 1-20 and items per block to 1-60; text that is not a number keeps the old value', () => {
    const m = make();
    expect(m.setBlocks('voice_reaction', 99)).toBe(20);
    expect(m.setBlocks('voice_reaction', 0)).toBe(1);
    expect(m.setItemsPerBlock('voice_reaction', 500)).toBe(60);
    expect(m.setItemsPerBlock('voice_reaction', -3)).toBe(1);
    expect(m.setItemsPerBlock('voice_reaction', '7')).toBe(7);
    expect(m.setBlocks('voice_reaction', 'abc')).toBeNull();
    expect(m.rows[0].blocks).toBe(1);
    expect(() => m.setBlocks('nope', 1)).toThrow(RangeError);
  });
  it('warns (legacy wording) when the pool has fewer problems than requested, and the plan is cut to the pool', () => {
    const m = make();
    m.setSelected('voice_reaction', true);
    m.setBlocks('voice_reaction', 2); m.setItemsPerBlock('voice_reaction', 5);
    expect(m.warnings()).toEqual(['목소리 반응하기: 문제은행에 6개뿐이라 요청한 10문제 중 6문제만 출제됩니다.']);
    expect(m.plan()).toEqual([{ activityId: 'voice_reaction', blocks: 2, itemsPerBlock: 5, requestedItems: 10, items: 6 }]);
    m.setItemsPerBlock('voice_reaction', 3);
    expect(m.warnings()).toEqual([]);
  });
  it('the plan holds only selected activities in the shown order (one-activity run = one checkbox)', () => {
    const m = make();
    m.setSelected('song_word', true);
    expect(m.plan().map((p) => p.activityId)).toEqual(['song_word']);
    m.setSelected('voice_reaction', true); m.moveDown('voice_reaction');
    expect(m.plan().map((p) => p.activityId)).toEqual(['song_word', 'voice_reaction']);
  });
  it('shortfallMessage is silent without a limit', () => {
    expect(shortfallMessage('x', 5, null)).toBeNull();
    expect(shortfallMessage('x', 5, 5)).toBeNull();
  });
});

function setup(mode, { ui = {} } = {}) {
  const services = { clock: fakeClock(), audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage: createMemoryStorage(), ui, doc: fakeTarget({ visibilityState: 'visible' }), win: fakeTarget() };
  let ctx = null;
  const controls = createSessionControls({ mode, ctxRef: () => ctx });
  return { services, controls, onContext: (c) => { ctx = c; }, identity: { userId: userIdFor(mode, 'P001'), mode } };
}

describe('behaviors during a session', () => {
  it('skip (test): the current problem is recorded as skipped with value "skip", has no unit, does not count as completed', async () => {
    const { services, controls, onContext, identity } = setup('test');
    const activity = {
      id: 'voice_reaction', blockCount: () => 2,
      runBlock: async (ctx, b) => {
        const result = await ctx.runProblem(`p${b}`, async ({ signal }) => {
          if (b === 0) { setTimeout(() => controls.skip(), 0); await abortableWait(5000, signal); }
          ctx.recorder.addUnit({ id: `u${b}`, tags: ['HIT'] }); ctx.completeTrial();
        });
        if (b === 0) expect(result).toEqual({ skipped: true });
      },
    };
    const { record } = await runActivity({ activity, services, identity, onContext });
    expect(record.data.units.map((u) => u.id)).toEqual(['u1']);
    expect(record.data.raw).toEqual([expect.objectContaining({ type: 'skipped', trialId: 'p0', value: 'skip' })]);
    expect(record.completedTrials).toBe(1);
  });

  it('records panel (test): pauses, shows what is recorded so far, and the problem restarts after the panel closes', async () => {
    let shown = null;
    const ui = { waitForResume: async (reason) => { shown = reason; } };
    const { services, controls, onContext, identity } = setup('test', { ui });
    const attempts = [];
    const activity = {
      id: 'voice_reaction', blockCount: () => 1,
      runBlock: async (ctx) => ctx.runProblem('p0', async ({ signal, attempt }) => {
        attempts.push(attempt);
        if (attempt === 1) { ctx.recorder.addRaw({ type: 'press', key: 't' }); setTimeout(() => { snapshot = controls.openRecords(); }, 0); await abortableWait(5000, signal); }
        ctx.completeTrial();
      }),
    };
    let snapshot = null;
    const { record } = await runActivity({ activity, services, identity, onContext });
    expect(attempts).toEqual([1, 2]);
    expect(shown).toBe('records_panel');
    expect(snapshot.raw).toEqual([{ type: 'press', key: 't' }]);
    expect(record.data.raw.map((r) => r.type)).toEqual(['press', 'interruption']);
  });

  it('abort (test): a partial record is saved: status aborted, partial true, completedTrials n', async () => {
    const { services, controls, onContext, identity } = setup('test');
    const activity = {
      id: 'voice_reaction', blockCount: () => 3,
      runBlock: async (ctx, b) => { await ctx.runProblem(`p${b}`, async () => { ctx.completeTrial(); }); if (b === 1) controls.abort(); },
    };
    const { record } = await runActivity({ activity, services, identity, onContext });
    expect(record).toMatchObject({ mode: 'test', userId: 'TEST', partial: true, completedTrials: 2 });
    expect(record.data.status).toBe('aborted');
    expect(await services.storage.getRecords({ mode: 'test' })).toHaveLength(1);
  });

  it('regular mode refuses skip, records panel and abort', () => {
    const controls = createSessionControls({ mode: 'regular', ctxRef: () => null });
    expect(controls.available()).toMatchObject({ skip: false, records: false, abort: false });
    expect(() => controls.skip()).toThrow();
    expect(() => controls.openRecords()).toThrow();
    expect(() => controls.abort()).toThrow();
    expect(controls.getCheckNotes()).toBeUndefined();
  });

  it('each flag really switches its behavior: turning one off makes that control refuse', () => {
    for (const [flag, call] of [['skipButton', (c) => c.skip()], ['recordsPanel', (c) => c.openRecords()], ['abortAllowed', (c) => c.abort()], ['checkNotes', (c) => c.setCheckNotes('x')]]) {
      const on = createSessionControls({ mode: 'test', ctxRef: () => null, behaviors: { ...behaviorsFor('test'), [flag]: true } });
      const off = createSessionControls({ mode: 'test', ctxRef: () => null, behaviors: { ...behaviorsFor('test'), [flag]: false } });
      expect(() => call(on), `${flag} on`).not.toThrow();
      expect(() => call(off), `${flag} off`).toThrow();
    }
  });

  it('check mode: ONE note for the whole session is saved in data.checkNotes with mode "check" and userId CHECK', async () => {
    const { services, controls, onContext, identity } = setup('check');
    controls.setCheckNotes('소리가 조금 늦게 나는 것 같다');
    controls.setCheckNotes('소리가 조금 늦게 나는 것 같다 / 키 안내가 헷갈림');
    const activity = { id: 'voice_reaction', blockCount: () => 1, runBlock: async (ctx) => { await ctx.runProblem('p0', async () => { ctx.completeTrial(); }); } };
    const { record } = await runActivity({ activity, services, identity, onContext, getCheckNotes: () => controls.getCheckNotes() });
    expect(record).toMatchObject({ mode: 'check', userId: 'CHECK' });
    expect(record.data.checkNotes).toBe('소리가 조금 늦게 나는 것 같다 / 키 안내가 헷갈림');
    expect(typeof record.data.checkNotes).toBe('string');
    const [saved] = await services.storage.getRecords({ mode: 'check' });
    expect(saved.data.checkNotes).toBe(record.data.checkNotes); // and so it is part of an export
  });

  it('a test-mode record has no checkNotes field', async () => {
    const { services, controls, onContext, identity } = setup('test');
    const activity = { id: 'voice_reaction', blockCount: () => 0 };
    const { record } = await runActivity({ activity, services, identity, onContext, getCheckNotes: () => controls.getCheckNotes() });
    expect('checkNotes' in record.data).toBe(false);
  });
});

describe('mode separation', () => {
  it('no test, demo or check record can come back from regular aggregation', async () => {
    const storage = createMemoryStorage();
    for (const mode of MODES) {
      const { services, onContext, identity } = setup(mode);
      await runActivity({ activity: { id: 'voice_reaction', blockCount: () => 1, runBlock: async (ctx) => { await ctx.runProblem('p', async () => ctx.completeTrial()); } }, services: { ...services, storage }, identity, onContext });
    }
    const all = await storage.getRecords({});
    expect(all.map((r) => r.mode).sort()).toEqual(['check', 'demo', 'regular', 'test']);
    expect(selectRecordsForAggregation(all).map((r) => r.mode)).toEqual(['regular']);
    for (const mode of ['test', 'demo', 'check']) expect((await storage.getRecords({ mode })).map((r) => r.userId)).toEqual([{ test: 'TEST', demo: 'DEMO', check: 'CHECK' }[mode]]);
  });
  it('the framework always sets mode, partial and completedTrials on what it saves', async () => {
    const { services, onContext, identity } = setup('regular');
    const { record } = await runActivity({ activity: { id: 'a', blockCount: () => 0 }, services, identity, onContext });
    expect(['mode', 'partial', 'completedTrials'].every((k) => k in record)).toBe(true);
    expect(readFileSync('src/config/modeBehaviors.json', 'utf-8')).toContain('extraTrialsOnPreference');
    vi.restoreAllMocks();
  });
});
