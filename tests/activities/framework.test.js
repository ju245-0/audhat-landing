import { describe, it, expect, vi } from 'vitest';
import {
  AudioNotRunningError, InterruptedError, PAD_KEYS, SessionAbortError, abortableWait, buildSessionRecord, createAudioPlayback,
  createKeyCapture, createRecorder, createTextInputCapture, measureTimerResolution, padKeyOf, runActivity,
} from '../../src/activities/framework/index.js';
import { createMemoryStorage, validateRecord } from '../../src/storage/index.js';
import { fakeAudioContext, fakeBuffer, fakeClock, fakeTarget, keyEvent } from './fakes.js';

describe('six-key pad', () => {
  it('maps top-row digits and numpad keys in the order 4,1,5,2,6,3 to bu bd t s wu wd', () => {
    expect(PAD_KEYS).toEqual(['bu', 'bd', 't', 's', 'wu', 'wd']);
    const digits = [4, 1, 5, 2, 6, 3];
    digits.forEach((d, i) => {
      expect(padKeyOf({ code: `Digit${d}` })).toBe(PAD_KEYS[i]);
      expect(padKeyOf({ code: `Numpad${d}` })).toBe(PAD_KEYS[i]);
    });
  });
  it('ignores every other key (digits 0, 7, 8, 9, letters, F and J)', () => {
    for (const code of ['Digit0', 'Digit7', 'Numpad8', 'KeyF', 'KeyJ', 'Space', 'Enter', undefined]) expect(padKeyOf({ code })).toBeNull();
  });
  it('capture: uses event.timeStamp, ignores auto-repeat, prevents default on pad keys only, and can be stopped', () => {
    const target = fakeTarget();
    const got = [];
    const capture = createKeyCapture({ target, onKey: (k) => got.push(k) });
    const a = keyEvent('Digit5', { timeStamp: 1234.5 });
    const rep = keyEvent('Digit5', { repeat: true, timeStamp: 1300 });
    const other = keyEvent('KeyA');
    [a, rep, other].forEach((e) => target.dispatch(e));
    expect(got).toEqual([{ key: 't', code: 'Digit5', timeStamp: 1234.5 }]);
    expect([a.defaultPrevented, rep.defaultPrevented, other.defaultPrevented]).toEqual([true, true, false]);
    capture.stop();
    target.dispatch(keyEvent('Digit2'));
    expect(got).toHaveLength(1);
    expect(target.count('keydown')).toBe(0);
  });
  it('text capture: first keydown counts even during IME composition; composition start and input times are kept', () => {
    const el = fakeTarget();
    const cap = createTextInputCapture(el);
    el.dispatch({ type: 'keydown', timeStamp: 100 });
    el.dispatch({ type: 'compositionstart', timeStamp: 110 });
    el.dispatch({ type: 'keydown', timeStamp: 150 });
    el.dispatch({ type: 'input', timeStamp: 160, inputType: 'insertCompositionText' });
    expect(cap.log).toEqual({ firstKeydownMs: 100, compositionStartMs: 110, inputEvents: [{ timeStamp: 160, inputType: 'insertCompositionText' }] });
    cap.stop();
    expect(el.count('keydown') + el.count('compositionstart') + el.count('input')).toBe(0);
  });
});

describe('audio playback', () => {
  it('refuses to start when the context is not running after resume()', async () => {
    const audio = createAudioPlayback({ audioContext: fakeAudioContext({ state: 'suspended', resumeTo: 'suspended' }) });
    await expect(audio.unlock()).rejects.toBeInstanceOf(AudioNotRunningError);
    expect(() => audio.playAt(fakeBuffer(1), 11)).toThrow(AudioNotRunningError);
  });
  it('unlock resumes a suspended context only when called (from a click)', async () => {
    const ctx = fakeAudioContext({ state: 'suspended' });
    const audio = createAudioPlayback({ audioContext: ctx });
    expect(ctx.state).toBe('suspended');
    await audio.unlock();
    expect(ctx.state).toBe('running');
  });
  it('unlock refuses when there is no user gesture', async () => {
    const audio = createAudioPlayback({ audioContext: fakeAudioContext(), userGestureActive: () => false });
    await expect(audio.unlock()).rejects.toBeInstanceOf(AudioNotRunningError);
  });
  it('schedules with source.start(when) and never uses setTimeout for stimulus timing', () => {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    const ctx = fakeAudioContext();
    const audio = createAudioPlayback({ audioContext: ctx });
    audio.playAt(fakeBuffer(1), 12.5);
    audio.beepAt(13);
    expect(ctx.started.map((s) => s.when)).toEqual([12.5, 13]);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('playSequence puts the clips back to back with the gap, by real buffer length', () => {
    const ctx = fakeAudioContext();
    const audio = createAudioPlayback({ audioContext: ctx });
    const seq = audio.playSequence([fakeBuffer(2), fakeBuffer(1.5), fakeBuffer(1)], 20, 500);
    expect(seq.map((s) => s.when)).toEqual([20, 22.5, 24.5]);
  });
  it('converts audio-clock time to the performance clock through getOutputTimestamp', () => {
    const audio = createAudioPlayback({ audioContext: fakeAudioContext() });
    expect(audio.ctxToPerfMs(10)).toBe(5000);
    expect(audio.ctxToPerfMs(10.5)).toBe(5500);
    const ctx = fakeAudioContext(); ctx.outputStamp = { contextTime: 0, performanceTime: 0 };
    expect(createAudioPlayback({ audioContext: ctx }).ctxToPerfMs(10)).toBeNull();
  });
  it('stopAll stops what is playing; env reports the device facts', () => {
    const ctx = fakeAudioContext();
    const audio = createAudioPlayback({ audioContext: ctx });
    audio.playAt(fakeBuffer(1), 11);
    audio.stopAll();
    expect(ctx.started[0].stopped).toBe(true);
    expect(audio.env()).toMatchObject({ sampleRate: 48000, baseLatency: 0.01, outputLatency: 0.04, contextState: 'running' });
  });
});

describe('abortableWait and timer resolution', () => {
  it('rejects at once when the signal aborts, and resolves when time is up', async () => {
    vi.useFakeTimers();
    const c = new AbortController();
    const p = abortableWait(5000, c.signal);
    c.abort(new SessionAbortError('x'));
    await expect(p).rejects.toBeInstanceOf(SessionAbortError);
    const q = abortableWait(100);
    vi.advanceTimersByTime(100);
    await expect(q).resolves.toBeUndefined();
    vi.useRealTimers();
  });
  it('measureTimerResolution finds the smallest step of a clock', () => {
    let t = 0;
    expect(measureTimerResolution(() => { t += 0.1; return t; }, 100)).toBeCloseTo(0.1, 5);
  });
});

describe('record building', () => {
  it('builds a record that storage accepts, with mode / partial / completedTrials always set', () => {
    const recorder = createRecorder();
    recorder.addUnit({ id: 'u1', tags: ['HIT'], measures: { rt_ms: 500 } });
    recorder.completeTrial();
    const record = buildSessionRecord({
      activityId: 'voice_reaction', userId: 'P001', mode: 'regular', sessionId: 'S1', stimulusSetVersion: 'legacy-v0', recorder,
      env: { userAgent: 'x' }, settings: { a: 1 }, now: () => new Date('2026-11-19T00:00:00.000Z'),
    });
    expect(() => validateRecord(record)).not.toThrow();
    expect(record).toMatchObject({ mode: 'regular', partial: false, completedTrials: 1, stimulusSetVersion: 'legacy-v0', kind: 'session' });
    expect(record.data).toMatchObject({ status: 'completed', units: [{ id: 'u1' }], presented: [], raw: [] });
    expect('checkNotes' in record.data).toBe(false);
  });
  it('aborted -> status aborted, partial true; check notes are one plain string in data.checkNotes', () => {
    const record = buildSessionRecord({
      activityId: 'a', userId: 'CHECK', mode: 'check', sessionId: 'S', recorder: createRecorder(), env: {}, settings: {}, aborted: true, checkNotes: 'memo',
    });
    expect(record).toMatchObject({ partial: true, completedTrials: 0 });
    expect(record.data).toMatchObject({ status: 'aborted', checkNotes: 'memo' });
    expect('stimulusSetVersion' in record).toBe(false);
  });
});

function makeServices({ ui = {} } = {}) {
  const doc = fakeTarget({ visibilityState: 'visible' });
  const win = fakeTarget();
  return { clock: fakeClock(), audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage: createMemoryStorage(), ui, doc, win };
}

describe('lifecycle runner', () => {
  const identity = { userId: 'P001', mode: 'regular' };

  it('runs load -> intro -> practice -> blocks -> finish -> dispose in order and saves one completed record', async () => {
    const order = [];
    const services = makeServices();
    const activity = {
      id: 'voice_reaction',
      load: async () => order.push('load'), intro: async () => order.push('intro'), practice: async () => order.push('practice'),
      blockCount: () => 2,
      runBlock: async (ctx, b) => { order.push(`block${b}`); await ctx.runProblem(`p${b}`, async () => { ctx.recorder.addUnit({ id: `u${b}`, tags: ['HIT'] }); ctx.completeTrial(); }); },
      finish: async () => order.push('finish'), dispose: () => order.push('dispose'),
    };
    const { record, aborted, recordId } = await runActivity({ activity, services, identity, stimulusSetVersion: 'legacy-v0' });
    expect(order).toEqual(['load', 'intro', 'practice', 'block0', 'block1', 'finish', 'dispose']);
    expect(aborted).toBe(false);
    expect(record).toMatchObject({ mode: 'regular', partial: false, completedTrials: 2 });
    expect(await services.storage.getRecords({})).toHaveLength(1);
    expect(recordId).toBe((await services.storage.getRecords({}))[0].id);
  });

  it('abort saves a partial record (aborted, partial true, completedTrials n), stops audio, and still disposes', async () => {
    const services = makeServices();
    const stop = vi.spyOn(services.audio, 'stopAll');
    const controller = new AbortController();
    let disposed = false;
    const activity = {
      id: 'voice_reaction', blockCount: () => 3, dispose: () => { disposed = true; },
      runBlock: async (ctx, b) => {
        await ctx.runProblem(`p${b}`, async () => { ctx.completeTrial(); });
        if (b === 1) controller.abort();
      },
    };
    const { record, aborted } = await runActivity({ activity, services, identity, signal: controller.signal });
    expect(aborted).toBe(true);
    expect(record).toMatchObject({ partial: true, completedTrials: 2 });
    expect(record.data.status).toBe('aborted');
    expect(disposed).toBe(true);
    expect(stop).toHaveBeenCalled();
    expect((await services.storage.getRecords({}))[0].partial).toBe(true);
  });

  it('a hidden tab interrupts the current problem: it is marked in raw, audio stops, the UI waits for a click, and the SAME problem restarts', async () => {
    const waited = [];
    const services = makeServices({ ui: { waitForResume: async (reason) => { waited.push(reason); } } });
    const attempts = [];
    const activity = {
      id: 'voice_reaction', blockCount: () => 1,
      runBlock: async (ctx) => {
        await ctx.runProblem('p0', async ({ signal, attempt }) => {
          attempts.push(attempt);
          if (attempt === 1) {
            services.doc.visibilityState = 'hidden';
            services.doc.dispatch({ type: 'visibilitychange' });
            await abortableWait(1000, signal); // would wait 1 s; the interruption cuts it
          }
          ctx.recorder.addUnit({ id: `u-${attempt}`, tags: ['HIT'] });
          ctx.completeTrial();
        });
      },
    };
    const { record } = await runActivity({ activity, services, identity });
    expect(attempts).toEqual([1, 2]);
    expect(waited).toEqual(['hidden']);
    expect(record.data.raw.filter((r) => r.type === 'interruption')).toEqual([expect.objectContaining({ type: 'interruption', trialId: 'p0', attempt: 1, reason: 'hidden' })]);
    expect(record.data.units.map((u) => u.id)).toEqual(['u-2']);
    expect(record.completedTrials).toBe(1);
  });

  it('a window blur interrupts the same way', async () => {
    const services = makeServices();
    const activity = {
      id: 'voice_reaction', blockCount: () => 1,
      runBlock: async (ctx) => ctx.runProblem('p0', async ({ signal, attempt }) => {
        if (attempt === 1) { services.win.dispatch({ type: 'blur' }); await abortableWait(1000, signal); }
      }),
    };
    const { record } = await runActivity({ activity, services, identity });
    expect(record.data.raw[0]).toMatchObject({ reason: 'blur' });
  });

  it('a normal error from an activity is not swallowed (and dispose still runs)', async () => {
    const services = makeServices();
    let disposed = false;
    const activity = { id: 'x', blockCount: () => 1, runBlock: async () => { throw new Error('boom'); }, dispose: () => { disposed = true; } };
    await expect(runActivity({ activity, services, identity })).rejects.toThrow('boom');
    expect(disposed).toBe(true);
    expect(await services.storage.getRecords({})).toEqual([]);
  });

  it('interruption listeners are removed when the session ends', async () => {
    const services = makeServices();
    await runActivity({ activity: { id: 'x', blockCount: () => 0 }, services, identity });
    expect(services.doc.count('visibilitychange') + services.win.count('blur')).toBe(0);
  });

  it('InterruptedError carries its reason', () => {
    expect(new InterruptedError('blur').reason).toBe('blur');
  });
});

describe('raceAbort', () => {
  it('settles with the promise, or rejects at once when the signal aborts (a screen waiting for a click must not outlive an abort)', async () => {
    const { raceAbort } = await import('../../src/activities/framework/index.js');
    await expect(raceAbort(Promise.resolve(5), new AbortController().signal)).resolves.toBe(5);
    const c = new AbortController();
    const never = new Promise(() => {});
    const p = raceAbort(never, c.signal);
    c.abort(new SessionAbortError('x'));
    await expect(p).rejects.toBeInstanceOf(SessionAbortError);
    const done = new AbortController(); done.abort(new SessionAbortError('y'));
    await expect(raceAbort(never, done.signal)).rejects.toBeInstanceOf(SessionAbortError);
  });
});
