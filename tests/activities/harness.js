// Shared test harness for the stream-style activities: fake audio context + fake keys + a wait() that advances a fake clock.
import { readFileSync } from 'node:fs';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { fakeAudioContext, fakeClock, fakeTarget, keyEvent } from './fakes.js';

export const manifestOf = (folder) => JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8'));
export const stubLoader = (clipsByFolder) => ({
  loadManifest: async (folder) => ({ manifestVersion: 1, stimulusSetVersion: 'legacy-v0', provisional: true, activityId: folder, clips: clipsByFolder[folder] }),
  loadClip: async (folder, id) => ({ id, buffer: { duration: (clipsByFolder[folder].find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
});

/** perf-clock time of an audio-clock time in the fake context (see fakes.js: contextTime 10 <-> performanceTime 5000) */
export const perfOf = (when) => 5000 + (when - 10) * 1000;
export const PAD_CODE = { bu: 'Digit4', bd: 'Digit1', t: 'Digit5', s: 'Digit2', wu: 'Digit6', wd: 'Digit3', space: 'Space', enter: 'Enter', numenter: 'NumpadEnter' };

/**
 * @param {object} o
 * @param {(provider)=>Promise<object>} o.loadMaterial
 * @param {(args)=>object} o.create     activity factory
 * @param {object} o.settings
 * @param {(info:{sources:any[], call:number, press:(key:string, perfMs:number)=>void, activity:object})=>void} [o.onPlay]
 *        called at every long wait() in which new audio was scheduled
 */
export async function runWith({ activityId, folders, loadMaterial, create, settings, volume, onPlay, mode = 'regular', seed = 5, extra = {}, minWaitMs = 1000, runOptions = {} }) {
  const loader = stubLoader(folders);
  const provider = createStimulusProvider({ loader, mode });
  const material = await loadMaterial(provider);
  const audioContext = fakeAudioContext();
  const clock = fakeClock();
  const audio = createAudioPlayback({ audioContext });
  const keyTarget = fakeTarget();
  const storage = createMemoryStorage();
  let consumed = 0;
  let call = 0;
  let activity = null;
  const press = (key, perfMs) => keyTarget.dispatch(keyEvent(PAD_CODE[key], { timeStamp: perfMs }));
  const wait = async (ms) => {
    clock.advance(ms);
    if (ms >= minWaitMs && audioContext.started.length > consumed) {
      const sources = audioContext.started.slice(consumed);
      consumed = audioContext.started.length;
      onPlay?.({ sources, call, press, activity });
      call += 1;
    }
  };
  activity = create({ material, provider, volume, settings, seed, keyTarget, wait, ui: {}, ...extra });
  const result = await runActivity({
    activity, services: { clock, audio, storage, ui: {}, doc: fakeTarget({ visibilityState: 'visible' }), win: fakeTarget() },
    identity: { userId: mode === 'regular' ? 'P001' : mode.toUpperCase(), mode }, settings, stimulusSetVersion: await provider.stimulusSetVersion(activityId), ...runOptions,
  });
  return { ...result, activity, audioContext, storage, material };
}
