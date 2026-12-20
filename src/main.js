import './style.css';
import { ACTIVITIES } from './activities.js';
import { createAudioLoader } from './audio/index.js';
import { createClock } from './activities/framework/index.js';
import { createAllocatingPersonalization } from './modes/personalization.js';
import { demoNow, demoSchedule } from './demo/demoMode.js'; // DEMO build only: both return null otherwise
import { builtinDaySchedule } from './modes/modes.js';
import { createDesignerStorage, createStorage } from './storage/index.js';
import { createSessionManager } from './auth/sessionManager.js';
import { createStimulusProvider } from './stimuli/provider.js';
import { createApp } from './ui/app.js';

// One AudioContext for the whole page, created on first use (inside a button click, so the browser lets it run).
let audioContext = null;
const getAudioContext = () => {
  audioContext ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)();
  return audioContext;
};

// Login session: the app talks to the server only through src/storage (fetch wrapper). Records are saved on this device first, then uploaded.
let app = null;
// DEV ONLY (removed from production builds): ?legacy-start opens the old start screen without a login, so the browser test harness (e2e/run.mjs) can keep driving the activities.
const legacyStart = import.meta.env.DEV && new URLSearchParams(window.location.search).has('legacy-start');
const local = createStorage();
const session = legacyStart ? null : createSessionManager({ local, localDesigner: createDesignerStorage(), onSessionLost: (message) => app?.sessionLost(message), onAccountChanged: () => app?.accountChanged() });
const storage = session ? session.storage : local;
const clockNow = demoNow(); // null outside the demo build
app = createApp({
  root: document.querySelector('#app'),
  services: {
    ...(session ? { session } : {}),
    storage,
    ...(clockNow ? { now: clockNow } : {}),
    personalization: createAllocatingPersonalization({ storage, ...(clockNow ? { now: clockNow } : {}), builtinSchedule: demoSchedule() ?? builtinDaySchedule() }),
    getAudioContext,
    createProvider: (mode) => createStimulusProvider({ loader: createAudioLoader({ getAudioContext }), mode }),
    clock: createClock(),
    win: window,
    doc: document,
    activities: ACTIVITIES,
  },
});
app.start();
