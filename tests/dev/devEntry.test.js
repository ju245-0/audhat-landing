// @vitest-environment jsdom
// Developer entry: the 7777 launcher (dev only), its buttons reach the same screens as the old codes, local only, banner everywhere.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { DEV_BANNER_TEXT, DEV_CODE, DEV_SERVER_CONNECT, DEV_USER_ID, createDevEntry } from '../../src/dev/devEntry.js';
import { TEST_MODE_CODE, DEMO_MODE_CODE, CHECK_MODE_CODE } from '../../src/config/modeCodes.js';

const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timeout: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = { loadManifest: async (folder) => manifestOf(folder), loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }) };
let app = null; let storage;
afterEach(() => { app?.dispose(); app = null; setActiveDesigner(null); vi.restoreAllMocks(); });

function open(over = {}) {
  storage = createMemoryStorage();
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  app = createApp({ root, services: {
    storage, designerStore: createMemoryDesignerStore(), designerPreset: null, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: () => {}, now: () => new Date('2026-12-03T09:00:00.000Z'), confirm: () => true, ...over,
  } });
  app.start();
}
const typeAndStart = (code) => { q('#participant-code').value = code; q('.start').click(); };
const screenText = () => q('.screen').textContent;
describe('developer entry (dev build)', () => {
  it('7777 at the participant-code box opens the launcher with six buttons and the banner; nothing else changes', async () => {
    open();
    expect(q('.dev-banner').hidden).toBe(true); // not visible before it is used
    typeAndStart(DEV_CODE);
    await until(() => q('.dev-launcher'), 'launcher');
    expect(qa('.dev-launcher button').map((b) => b.textContent)).toEqual(['일반 모드', '테스트 (0000)', '시연 (0001)', '점검 (0002)', '상담가 화면', '설계자 모드']);
    expect(q('.dev-banner').hidden).toBe(false);
    expect(q('.dev-banner').textContent).toContain(DEV_BANNER_TEXT);
    expect(q('.dev-server-checkbox').disabled).toBe(true); expect(q('.dev-server-checkbox').checked).toBe(false); expect(DEV_SERVER_CONNECT.enabled).toBe(false);
  });
  it('7777 in the mode-code box opens it too; a wrong mode code is still an error', async () => {
    open();
    q('.mode-toggle').click(); q('#mode-code').value = 'nope'; q('.mode-confirm').click();
    expect(q('.mode-error').textContent).toContain('올바르지');
    q('#mode-code').value = DEV_CODE; q('.mode-confirm').click();
    await until(() => q('.dev-launcher'), 'launcher');
  });
  it('각 버튼은 예전 코드와 같은 화면으로 간다: 테스트 / 시연 / 점검', async () => {
    for (const [btn, code, marker] of [['.dev-test', TEST_MODE_CODE, '.run-plan'], ['.dev-demo', DEMO_MODE_CODE, '.run-plan'], ['.dev-check', CHECK_MODE_CODE, '.run-check']]) {
      open(); q('.mode-toggle').click(); q('#mode-code').value = code; q('.mode-confirm').click();
      await until(() => q(marker), `old ${code}`); const old = screenText();
      open(); typeAndStart(DEV_CODE); await until(() => q('.dev-launcher'), 'launcher'); q(btn).click();
      await until(() => q(marker), `dev ${code}`);
      expect(screenText()).toBe(old);
      expect(q('.dev-banner').hidden).toBe(false);
    }
  });
  it('상담가 화면 / 설계자 모드 = the same screens as the start screen buttons', async () => {
    open(); q('.counselor-toggle').click();
    await until(() => q('.toggle-modes'), 'old counselor'); const oldC = screenText();
    open(); typeAndStart(DEV_CODE); await until(() => q('.dev-launcher'), 'l1'); q('.dev-counselor').click(); await until(() => q('.toggle-modes'), 'dev counselor');
    expect(screenText()).toBe(oldC);
    open(); q('.designer-toggle').click();
    await until(() => q('.banner-designer'), 'old designer'); const oldD = screenText();
    open(); typeAndStart(DEV_CODE); await until(() => q('.dev-launcher'), 'l2'); q('.dev-designer').click(); await until(() => q('.banner-designer'), 'dev designer');
    expect(screenText()).toBe(oldD);
    expect(q('.dev-banner').hidden).toBe(false);
  });
  it('일반 모드: the participant code is DEV (오늘의 활동); the banner button returns to the launcher; 나가기 hides the banner', async () => {
    const actions = { regular: vi.fn(), mode: vi.fn(), counselor: vi.fn(), designer: vi.fn(), exit: vi.fn(), toLauncher: (o) => o() };
    const host = document.createElement('div'); document.body.replaceChildren(host);
    const dev = createDevEntry({ frame: (...n) => host.replaceChildren(...n), actions });
    host.append(dev.banner); dev.openLauncher(); host.querySelector('.dev-regular').click();
    expect(actions.regular).toHaveBeenCalledWith(DEV_USER_ID); expect(DEV_USER_ID).toBe('DEV');
    open(); typeAndStart(DEV_CODE); await until(() => q('.dev-launcher'), 'launcher'); q('.dev-regular').click();
    await until(() => q('.start-today'), 'today');
    expect(q('.dev-banner').hidden).toBe(false);
    q('.dev-to-launcher').click(); await until(() => q('.dev-launcher'), 'back to launcher');
    q('.dev-exit').click(); await until(() => q('#participant-code'), 'start');
    expect(q('.dev-banner').hidden).toBe(true);
  });
  it('local only: no network call, records go to the storage object (IndexedDB in the browser)', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    open(); typeAndStart(DEV_CODE); await until(() => q('.dev-launcher'), 'launcher'); q('.dev-regular').click(); await until(() => q('.start-today'), 'today');
    expect(f).not.toHaveBeenCalled();
    expect(await storage.listRecords({})).toEqual([]); // nothing written elsewhere
    vi.unstubAllGlobals();
  });
  it('with devEntry switched off, 7777 is just a participant code and there is no banner', async () => {
    open({ devEntry: false });
    expect(q('.dev-banner')).toBeNull();
    typeAndStart(DEV_CODE);
    await until(() => q('.start-today'), 'plain participant');
    expect(q('.dev-launcher')).toBeNull();
  });
});
