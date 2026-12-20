import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import settingsJson from '../../src/stimuli/legacy/voice_reaction.settings.json';
import { createVoiceReactionActivity, rescoreUnits } from '../../src/activities/voiceReaction/activity.js';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { fakeAudioContext, fakeClock, fakeTarget, keyEvent } from './fakes.js';

const doc = JSON.parse(readFileSync('public/audio/voice_reaction/manifest.web.json', 'utf-8'));
const loader = {
  loadManifest: async () => ({ stimulusSetVersion: 'legacy-v0', provisional: true, clips: doc.clips }),
  loadClip: async (folder, id) => ({ id, buffer: { duration: doc.clips.find((c) => c.id === id).duration_ms / 1000 } }),
};
const settings = { ...settingsJson, betweenProblemsS: 5 };

/** Runs the activity with a fake audio context and a scripted "participant". answer(unit) -> {key, afterMs} | null */
async function run({ volume = { blocks: 1, itemsPerBlock: 2 }, answer = () => null, seed = 11, mode = 'regular', extra = {} } = {}) {
  const provider = createStimulusProvider({ loader, mode });
  const material = await provider.voiceReaction();
  const audioContext = fakeAudioContext();
  const clock = fakeClock();
  const audio = createAudioPlayback({ audioContext });
  const keyTarget = fakeTarget();
  const doc2 = fakeTarget({ visibilityState: 'visible' });
  const win = fakeTarget();
  const storage = createMemoryStorage();
  const waits = [];
  let utterancesDone = 0;
  const activity = createVoiceReactionActivity({
    material, provider, volume, settings, seed, keyTarget,
    wait: async (ms) => { waits.push(ms); },
    ui: {
      showStatus: (phase) => {
        if (phase !== 'playing') return;
        // the problem that is about to play: the last N audio sources are its utterances
        const problem = activity.problems()[utterancesDone++];
        const sources = audioContext.started.slice(-problem.utterances.length);
        sources.forEach((src, i) => {
          const a = answer(problem.utterances[i], problem, i);
          if (a) keyTarget.dispatch(keyEvent(a.key, { timeStamp: 5000 + (src.when - 10) * 1000 + a.afterMs }));
        });
      },
    },
    ...extra,
  });
  const services = { clock, audio, storage, ui: {}, doc: doc2, win };
  const result = await runActivity({
    activity, services, identity: { userId: mode === 'regular' ? 'P001' : mode.toUpperCase(), mode }, settings,
    stimulusSetVersion: await provider.stimulusSetVersion('voice_reaction'),
  });
  return { ...result, activity, audioContext, waits, storage };
}

const perfect = (u) => (u.isTransition ? { key: u.correctAnswer === 'O' ? 'Digit5' : 'Digit2', afterMs: 500 } : null);

describe('voice reaction activity (fake audio, fake keys)', () => {
  it('a perfect participant: every switch is HIT, every other utterance CRJ; the record is complete', async () => {
    const { record, activity } = await run({ answer: perfect });
    const units = record.data.units;
    expect(units).toHaveLength(activity.problems().reduce((n, p) => n + p.utterances.length, 0));
    for (const u of units) {
      expect(() => validateUnit(u)).not.toThrow();
      expect(u.tags).toEqual([u.attrs.isTransition ? 'HIT' : 'CRJ']);
    }
    expect(record).toMatchObject({ activityId: 'voice_reaction', userId: 'P001', mode: 'regular', partial: false, completedTrials: 2, stimulusSetVersion: 'legacy-v0', kind: 'session' });
    expect(record.data.status).toBe('completed');
  });

  it('stores raw data: the problems, the presses, what was presented, the environment and the settings; no derived scores', async () => {
    const { record, storage } = await run({ answer: perfect });
    const types = record.data.raw.map((r) => r.type);
    expect(types.filter((t) => t === 'problem')).toHaveLength(2);
    expect(types.filter((t) => t === 'press').length).toBeGreaterThan(0);
    const roles = new Set(record.data.presented.map((p) => p.role));
    expect([...roles].sort()).toEqual(['cue_beep', 'reference', 'utterance']);
    const utt = record.data.presented.find((p) => p.role === 'utterance');
    expect(Object.keys(utt)).toEqual(expect.arrayContaining(['trialId', 'role', 'clipId', 'sha256', 'scheduledMs', 'onsetPerfMs']));
    expect(utt.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.data.env).toMatchObject({ sampleRate: 48000, outputLatency: 0.04, baseLatency: 0.01 });
    expect('userAgent' in record.data.env && 'timerResolutionMs' in record.data.env).toBe(true);
    expect(record.data.settings.windows).toEqual(settingsJson.windows);
    expect((await storage.getRecords({ mode: 'regular' }))).toHaveLength(1); // saved through src/storage
  });

  it('re-scoring from the SAVED record gives exactly the same units', async () => {
    const { storage } = await run({
      answer: (u, p, i) => (i % 3 === 0 ? { key: 'Digit5', afterMs: 400 + i * 37 } : i % 4 === 1 ? { key: 'Digit2', afterMs: 900 } : null),
    });
    const [saved] = await storage.getRecords({});
    expect(saved.data.units.some((u) => u.tags.includes('LAT') || u.tags.includes('WRG') || u.tags.includes('COM') || u.tags.includes('OMI'))).toBe(true);
    expect(rescoreUnits(saved)).toEqual(saved.data.units);
  });

  it('the same seed builds the same problems; a different seed picks other scripts or voices', async () => {
    const a = await run({ seed: 5 });
    const b = await run({ seed: 5 });
    const c = await run({ seed: 6 });
    const sig = (r) => JSON.stringify(r.activity.problems().map((p) => [p.scriptId, p.seed, p.referenceSpeaker, p.speakerVoiceMap]));
    expect(sig(a)).toBe(sig(b));
    expect(sig(a)).not.toBe(sig(c));
  });

  it('plays the utterances 500 ms apart on the audio clock (start(when)), after the reference voice and the cue beep', async () => {
    const { audioContext, activity } = await run({ volume: { blocks: 1, itemsPerBlock: 1 } });
    const problem = activity.problems()[0];
    const n = problem.utterances.length;
    const utt = audioContext.started.slice(-n);
    for (let i = 1; i < n; i += 1) {
      const prevDur = problem.utterances[i - 1].durationMs / 1000;
      expect(utt[i].when - utt[i - 1].when).toBeCloseTo(prevDur + 0.5, 6);
    }
    const beep = audioContext.started.find((s) => s.frequency);
    expect(beep).toBeDefined();
    expect(utt[0].when).toBeGreaterThan(beep.when + 0.2 + 0.5 - 1e-9);
  });

  it('waits 5 s between problems, but not after the last one', async () => {
    const { waits } = await run({ volume: { blocks: 1, itemsPerBlock: 2 } });
    expect(waits.filter((w) => w === 5000)).toHaveLength(1);
  });

  it('uses only O (pad 5) and X (pad 2): other pad keys are in raw but never in a unit', async () => {
    const { record } = await run({ answer: (u, p, i) => (i === 1 ? { key: 'Digit4', afterMs: 300 } : null) });
    expect(record.data.raw.some((r) => r.type === 'press' && r.key === 'bu' && r.answer === null)).toBe(true);
    expect(record.data.units.every((u) => u.attrs.answer === null)).toBe(true);
  });

  it('refuses to run when the stimulus pool has fewer scripts than requested', async () => {
    await expect(run({ volume: { blocks: 6, itemsPerBlock: 6 } })).rejects.toThrow(RangeError);
  });

  it('check mode: the judgment info (units, presses, windows) is handed over after each problem', async () => {
    const seen = [];
    const { record } = await run({ mode: 'check', answer: perfect, extra: { onJudgment: async (info) => { seen.push(info); } } });
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatchObject({ trialId: 'p1', windows: settingsJson.windows });
    expect(seen[0].units.length).toBeGreaterThan(0);
    expect(seen[0].presses[0]).toHaveProperty('timeStamp');
    expect(record).toMatchObject({ mode: 'check', userId: 'CHECK' });
  });
});
