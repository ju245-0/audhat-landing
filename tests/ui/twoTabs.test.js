// @vitest-environment jsdom
// Two-tab guard at the app level: a second tab cannot start a day while another tab holds it; one tab alone behaves as before.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { newFlowRecord, FLOW_KIND } from '../../src/flow/flowRecords.js';
import { fakeAudioContext } from '../activities/fakes.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = { loadManifest: async (folder) => manifestOf(folder), loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }) };
const until = async (fn, label) => { for (const end = Date.now() + 8000; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const NOW = new Date('2026-12-03T10:00:00.000Z');

let app = null;
afterEach(() => { app?.dispose?.(); app = null; });
function makeApp(over = {}) {
  const root = document.createElement('div'); document.body.replaceChildren(root);
  const storage = createMemoryStorage();
  app = createApp({ root, services: { storage, designerPreset: null, personalization: createPersonalizationStub({ todaysActivities: ['voice_reaction'] }), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (mode) => createStimulusProvider({ loader, mode }), clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, wait: async () => {}, now: () => NOW, ...over } });
  app.start();
  return { storage };
}
async function tryStart() {
  typeInto('#participant-code', 'P001'); q('.start').click();
  await until(() => q('input[name="preferred"]'), 'today');
  q('input[name="preferred"]').click(); q('.start-today').click();
}
const lockHeldByOtherTab = () => ({ request: (name, opts, cb) => Promise.resolve(cb(null)), query: async () => ({ held: [{ name: 'audhat-day:P001' }] }) });
const freeLocks = () => { const held = new Set(); return { request(name, o, cb) { if (held.has(name)) return Promise.resolve(cb(null)); held.add(name); return Promise.resolve(cb({ name })).finally(() => held.delete(name)); }, query: async () => ({ held: [...held].map((name) => ({ name })) }) }; };
const seedDay = async (storage, beatMs) => { const r = newFlowRecord({ id: 'OTHERTAB', userId: 'P001', mode: 'regular', now: new Date(beatMs), plan: [{ activityId: 'voice_reaction', name: 'x' }] }); r.data.heartbeatAt = new Date(beatMs).toISOString(); await storage.saveRecord(r); };

describe('a second tab cannot start a day that is alive in another tab', () => {
  it('Web Locks: the lock is held elsewhere -> the Korean message, no day record, nothing destructive (only a way back home)', async () => {
    const { storage } = makeApp({ locks: lockHeldByOtherTab() });
    await tryStart();
    await until(() => q('.day-blocked'), 'blocked message');
    expect(document.body.textContent).toContain('다른 창에서 진행 중이에요');
    expect(await storage.getRecords({ kind: FLOW_KIND })).toHaveLength(0);
    expect(q('.go-back').disabled).toBe(false); // the way back (the screen's own back link, lifted into the fixed header)
    expect(q('.start-today')).toBeNull(); expect(q('.go-start.abort')).toBeNull();
  });
  it('without Web Locks a fresh heartbeat of an unfinished day blocks; the other tab\'s day is left untouched', async () => {
    const { storage } = makeApp({ locks: null });
    await seedDay(storage, NOW.getTime() - 5000);
    await tryStart();
    await until(() => q('.day-blocked'), 'blocked message');
    expect((await storage.getRecords({ ids: ['OTHERTAB'] }))[0].data.status).toBe('in_progress');
  });
  it('without Web Locks a stale heartbeat does not block: the new day starts and the old one is marked interrupted', async () => {
    const { storage } = makeApp({ locks: null });
    await seedDay(storage, NOW.getTime() - 120000);
    await tryStart();
    let rows = [];
    for (const end = Date.now() + 5000; Date.now() < end;) { rows = await storage.getRecords({ ids: ['OTHERTAB'] }); if (rows[0].data.status === 'interrupted') break; await new Promise((r) => setTimeout(r, 10)); }
    expect(rows[0].data.status).toBe('interrupted');
    expect(q('.day-blocked')).toBeNull();
  });
  it('one tab alone (free lock) starts normally', async () => {
    makeApp({ locks: freeLocks() });
    await tryStart();
    await new Promise((r) => setTimeout(r, 50));
    expect(q('.day-blocked')).toBeNull();
  });
});
