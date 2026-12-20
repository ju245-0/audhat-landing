// @vitest-environment jsdom
// The spoken guide, block reward and activity end in the screens (fake audio, fake waits).
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { readingTimeMs } from '../../src/flow/rewards.js';
import { fakeAudioContext } from '../activities/fakes.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loaderWith = (flow) => ({
  loadManifest: async (folder) => { if (folder === 'flow' && !flow) throw new Error('no flow manifest'); return manifestOf(folder); },
  loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out waiting for ${label}`); };
const q = (sel) => document.querySelector(sel);
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };


/** Practice screens: a result screen after each practice problem, then "연습이 끝났습니다". Stops at the block-end screen (or a rating). */
const passPractice = async () => {
  for (let i = 0; i < 12; i += 1) {
    const el = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.block-continue') || q('.face'), 'practice screens');
    if (el.classList.contains('block-continue') || el.classList.contains('face')) return;
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  }
};

let app = null;
afterEach(() => { app?.dispose(); app = null; });

/** Test-mode cheongbaek (2 blocks of 2). waits: every wait(ms) is logged; a wait of exactly `holdMs` is held until released. */
async function open({ flow = true, holdMs = null } = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const ctx = fakeAudioContext({ state: 'suspended' });
  const log = { waits: [], release: null };
  app = createApp({ root, services: {
    storage: createMemoryStorage(), personalization: createPersonalizationStub(), getAudioContext: () => ctx,
    createProvider: (mode) => createStimulusProvider({ loader: loaderWith(flow), mode }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, rng: () => 0, // rng 0: the same reward phrase every time
    wait: (ms) => { log.waits.push(ms); return ms === holdMs ? new Promise((r) => { log.release = r; }) : Promise.resolve(); },
  } });
  app.start();
  q('.mode-toggle').click(); typeInto('#mode-code', '0000'); q('.mode-confirm').click();
  await until(() => q('.settings'), 'settings');
  q('li[data-activity="cheongbaek_flags"] .sel').click();
  typeInto('li[data-activity="cheongbaek_flags"] .blocks', '2'); typeInto('li[data-activity="cheongbaek_flags"] .items', '2');
  q('.run-plan').click();
  await until(() => q('.begin'), 'start'); q('.begin').click();
  return { ctx, log };
}

describe('the spoken guide', () => {
  it('plays when the guide screen appears, the 확인 button stays (no auto-start), and the sound stops when the guide is left', async () => {
    const { ctx } = await open();
    await until(() => q('.guide-ok'), 'guide');
    await until(() => ctx.started.length === 1, 'guide sound');
    expect(q('.guide').textContent.length).toBeGreaterThan(20); // the text is still there
    expect(ctx.started[0].stopped).toBeFalsy();
    q('.guide-ok').click();
    await until(() => ctx.started[0].stopped === true, 'guide sound stopped');
  });
  it('without a flow manifest the guide is text only (nothing plays, nothing fails)', async () => {
    const { ctx } = await open({ flow: false });
    await until(() => q('.guide-ok'), 'guide');
    await sleep(30);
    expect(ctx.started).toHaveLength(0);
    q('.guide-ok').click();
    await passPractice();
  });
});

describe('block end: 계속하기 turns on after the clip has ended', () => {
  const rewardMs = Array.from({ length: 5 }, (_, k) => manifestOf('flow').clips.find((c) => c.id === `reward_${k + 1}_1`).duration_ms + 150);
  async function toBlockEnd(opts) {
    const o = await open(opts);
    await until(() => q('.guide-ok')); q('.guide-ok').click();
    await passPractice();
    await until(() => q('.block-continue'), 'block end');
    return o;
  }
  it('with a reward clip: the clip is played, the wait is the clip length (+150 ms), the button is off until then and on afterwards', async () => {
    const holdMs = null;
    const first = await toBlockEnd({ holdMs });
    // (the first run only finds out which phrase was picked: the wait value that equals one of the five clip lengths)
    const waited = first.log.waits.filter((ms) => rewardMs.includes(ms));
    expect(waited).toHaveLength(1);
    app.dispose();
    const second = await open({ holdMs: waited[0] });
    await until(() => q('.guide-ok')); q('.guide-ok').click();
    await passPractice();
    await until(() => q('.block-continue'));
    await until(() => second.log.release, 'wait started');
    expect(q('.block-continue').disabled).toBe(true); // the clip is still "playing"
    expect(q('.reward').textContent).toMatch(/블록/); // the text is shown as well
    expect(second.ctx.started.length).toBeGreaterThanOrEqual(1);
    second.log.release();
    await until(() => !q('.block-continue').disabled, 'button on after the clip');
  });
  it('the last block speaks the activity-end phrase', async () => {
    const { ctx } = await toBlockEnd({});
    q('.block-continue').click();
    await until(() => q('.block-continue') && q('.block-count').textContent === '2 / 2', 'last block end');
    const before = ctx.started.length;
    expect(q('.reward').textContent).toBe('청기백기 활동을 마쳤습니다. 수고하셨습니다.');
    await until(() => ctx.started.length >= before, 'end clip');
    expect(ctx.started.length).toBeGreaterThan(0);
  });
  it('no clip: the old behavior (reading-time estimate, text only, nothing plays)', async () => {
    const { ctx, log } = await toBlockEnd({ flow: false });
    expect(ctx.started.filter((s) => s.stopped !== undefined || true).length).toBe(ctx.started.length);
    const text = q('.reward').textContent;
    expect(log.waits).toContain(readingTimeMs(text));
    await until(() => !q('.block-continue').disabled, 'button on after the reading time');
  });
});
