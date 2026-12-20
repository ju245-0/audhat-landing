// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createClock } from '../../src/activities/framework/index.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { blockEndNodes } from '../../src/flow/flowScreens.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = {
  loadManifest: async (folder) => manifestOf(folder),
  loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
};

const until = async (fn, label = 'condition') => {
  for (const deadline = Date.now() + 8000; Date.now() < deadline;) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error(`timed out waiting for ${label}`);
};
const q = (sel) => document.querySelector(sel);
const VR = 'li[data-activity="voice_reaction"]';
const click = (sel) => q(sel).click();

let root; let storage; let audioContext; let downloads;
function makeApp(over = {}) {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  storage = createMemoryStorage();
  audioContext = fakeAudioContext({ state: 'suspended' });
  downloads = [];
  const app = createApp({
    root,
    services: {
      storage, designerPreset: null, personalization: createPersonalizationStub({ todaysActivities: ['voice_reaction'] }),
      getAudioContext: () => audioContext, createProvider: (mode) => createStimulusProvider({ loader, mode }),
      clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, wait: async () => {}, // constant clock: the instruction-key response loop ends at once
      download: (text) => downloads.push(text), ...over,
    },
  });
  app.start();
  return app;
}
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const openModeBox = () => click('.mode-toggle');
const enterCode = (code) => { openModeBox(); typeInto('#mode-code', code); click('.mode-confirm'); };

beforeEach(() => { vi.restoreAllMocks(); });

describe('start screen', () => {
  it('shows a participant code field and a small "테스트 모드" text button that reveals a code field', () => {
    makeApp();
    expect(q('#participant-code')).not.toBeNull();
    expect(q('.mode-toggle').textContent).toBe('테스트 모드');
    expect(q('.mode-box').hidden).toBe(true);
    openModeBox();
    expect(q('.mode-box').hidden).toBe(false);
  });
  it('a wrong mode code shows an error and clears the field', () => {
    makeApp();
    enterCode('1234');
    expect(q('.mode-error').textContent).toMatch(/올바르지/);
    expect(q('#mode-code').value).toBe('');
    expect(q('.banner')).toBeNull();
  });
  it('an empty participant code is refused with a message (regular mode)', () => {
    makeApp();
    click('.start');
    expect(q('.error').textContent).toMatch(/참가자 코드/);
    expect(q('.start-today')).toBeNull();
  });
  it('0000 opens test mode with a full-width "테스트 모드" banner and the settings screen', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'), 'settings');
    expect(q('.banner-full').textContent).toBe('테스트 모드');
    expect(q('.banner-corner')).toBeNull();
  });
  it('0001 opens demo mode with the small "시연 모드" corner label', async () => {
    makeApp();
    enterCode('0001');
    await until(() => q('.settings'), 'settings');
    expect(q('.banner-corner').textContent).toBe('시연 모드');
    expect(q('.banner-full')).toBeNull();
  });
  it('0002 opens check mode: pick one activity', async () => {
    makeApp();
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'), 'picker');
    expect([...document.querySelectorAll('input[name="check-activity"]')].map((i) => i.value).sort()).toEqual(['cheongbaek_flags', 'dictation', 'instruction_key', 'listening_in_noise', 'recall_answer', 'shape_direction_switch', 'song_word', 'voice_reaction']);
    expect(q('.run-check').disabled).toBe(true);
  });
  it('the export button downloads a JSON of the stored records', async () => {
    makeApp();
    await storage.saveRecord({ userId: 'P1', activityId: 'voice_reaction', recordedAt: '2026-11-19T00:00:00.000Z', mode: 'regular', data: { units: [] } });
    click('.export');
    await until(() => downloads.length, 'download');
    expect(JSON.parse(downloads[0]).records).toHaveLength(1);
  });
});

describe('regular mode: 오늘의 활동', () => {
  it('shows the stub activities and the Korean preference question; a choice is needed to start; the choice goes to onPreferenceSelected', async () => {
    const seen = [];
    makeApp({ personalization: createPersonalizationStub({ todaysActivities: ['voice_reaction'], onSelected: async (u, a) => seen.push([u, a]) }) });
    typeInto('#participant-code', ' P001 ');
    click('.start');
    await until(() => q('input[name="preferred"]'), 'today');
    expect(root.textContent).toContain('오늘 가장 마음에 드는 활동을 골라주세요.');
    expect(root.textContent).toContain('목소리 반응하기');
    expect(q('.start-today').disabled).toBe(true);
    q('input[name="preferred"]').click();
    expect(q('.start-today').disabled).toBe(false);
    click('.start-today');
    await until(() => seen.length, 'preference');
    expect(seen).toEqual([['P001', 'voice_reaction']]);
  });
  it('has no settings screen, no skip, no records panel in regular mode', async () => {
    makeApp();
    typeInto('#participant-code', 'P001');
    click('.start');
    await until(() => q('input[name="preferred"]'));
    expect(q('.settings')).toBeNull();
    q('input[name="preferred"]').click();
    click('.start-today');
    await until(() => q('.begin'), 'begin');
    click('.begin');
    await until(() => q('.guide-ok'), 'guide');
    expect(q('.skip')).toBeNull();
    expect(q('.records')).toBeNull();
    expect(q('.abort')).toBeNull();
  });
  it('the key guide: hidden on the guide screen, shown with the activity own keys (O / X) once the guide is confirmed, gone when the run ends', async () => {
    makeApp();
    typeInto('#participant-code', 'P001'); click('.start');
    await until(() => q('input[name="preferred"]')); q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok'), 'guide');
    expect(q('.key-guide').hidden).toBe(true);
    click('.guide-ok');
    await until(() => !q('.key-guide').hidden, 'key guide');
    expect([...q('.key-guide').querySelectorAll('svg')].map((s) => s.dataset.key)).toEqual(['o', 'x']);
    expect(q('.key-pressed, .pressed-key')).toBeNull(); // the pressed-key display is a demo-mode thing
  });
});

describe('settings screen (test / demo)', () => {
  async function openSettings(code = '0000') {
    makeApp();
    enterCode(code);
    await until(() => q('.settings'), 'settings');
  }
  it('has a checkbox, up/down buttons, blocks (1-20) and items (1-60) inputs and an estimated time per activity', async () => {
    await openSettings();
    expect(document.querySelectorAll('li[data-activity]')).toHaveLength(8);
    expect(q('.sel')).not.toBeNull();
    expect(q('.up')).not.toBeNull(); expect(q('.down')).not.toBeNull();
    expect(q('.blocks').min).toBe('1'); expect(q('.blocks').max).toBe('20');
    expect(q('.items').min).toBe('1'); expect(q('.items').max).toBe('60');
    expect(q('.estimate').textContent).toMatch(/^예상 약 \d+분 \d+초$/);
    expect(q('.run-plan').disabled).toBe(true);
    q('.sel').click();
    expect(q('.run-plan').disabled).toBe(false);
    for (const e of document.querySelectorAll('.estimate')) expect(e.textContent).toMatch(/^예상 약 \d+분 \d+초$/);
  });
  it('shows the legacy-style warning when the pool has fewer problems than requested', async () => {
    await openSettings();
    q(`${VR} .sel`).click();
    typeInto(`${VR} .blocks`, '8'); typeInto(`${VR} .items`, '5');
    expect(q('.warnings').textContent).toMatch(/목소리 반응하기: 문제은행에 32개뿐이라 요청한 40문제 중 32문제만 출제됩니다\./);
  });
  it('out-of-range numbers are brought back into range', async () => {
    await openSettings();
    typeInto(`${VR} .blocks`, '99');
    expect(q(`${VR} .blocks`).value).toBe('20');
    typeInto(`${VR} .items`, '0');
    expect(q(`${VR} .items`).value).toBe('1');
  });
});

/** After the last problem of the LAST activity: block end -> participation -> daily evaluation -> results ready -> result cards -> start screen. */
async function finishTestFlow(face = '4', text = '오늘 한 활동 메모') {
  await clickBlockContinue();
  await rateAndFinish(face, text);
}
const clickBlockContinue = async () => { // 계속하기 turns on only after the message was read (the fake wait ends at once)
  await until(() => q('.block-continue') && !q('.block-continue').disabled, 'block end (enabled)'); click('.block-continue');
};
const rateAndFinish = async (face = '4', text = '오늘 한 활동 메모') => {
  await until(() => q('.face'), 'participation'); q(`.face[data-value="${face}"]`).click(); click('.participation-next');
  await dailyTail(text);
};
const dailyTail = async (text = '오늘 한 활동 메모') => {
  await until(() => q('.daily-text'), 'daily evaluation'); typeInto('.daily-text', text); click('.daily-submit');
  await until(() => q('.results-open'), 'results ready'); click('.results-open');
  await until(() => q('.result-next'), 'results'); click('.result-next');
  await until(() => q('.start'), 'start screen');
};

const passPractice = async () => {
  for (let i = 0; i < 12; i += 1) {
    const el = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.block-continue') || q('.face'), 'practice screens');
    if (el.classList.contains('block-continue') || el.classList.contains('face')) return;
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  }
};

/** Click through one voice-reaction session. */
async function playThrough({ problems = 1 } = {}) {
  await until(() => q('.begin'), 'begin'); click('.begin');
  await until(() => q('.guide-ok'), 'guide'); click('.guide-ok');
  for (let i = 0; i < problems; i += 1) {
    await until(() => q('.start-problem'), 'reference'); click('.start-problem');
    if (q('.judgment-next') || await until(() => q('.judgment-next') || q('.start-problem') || q('.check-done') || q('.home'), 'after problem').then((el) => el.className === 'judgment-next')) {
      if (q('.judgment-next')) click('.judgment-next');
    }
  }
}

describe('running an activity', () => {
  it('test mode: abort saves a partial record for user TEST', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'));
    q(`${VR} .sel`).click();
    typeInto(`${VR} .blocks`, '1'); typeInto(`${VR} .items`, '2');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.start-problem'));
    expect(q('.skip')).not.toBeNull(); expect(q('.records')).not.toBeNull();
    click('.abort');
    await until(() => q('.home'), 'home');
    const [rec] = await storage.getRecords({ mode: 'test', activityId: 'voice_reaction' });
    expect(rec).toMatchObject({ userId: 'TEST', mode: 'test', partial: true, completedTrials: 0 });
    expect(rec.data.status).toBe('aborted');
    const [flow] = await storage.getRecords({ mode: 'test', kind: 'flow' });
    expect(flow.data).toMatchObject({ status: 'aborted' });
    expect(flow.data.plan[0]).toMatchObject({ activityId: 'voice_reaction', status: 'aborted' });
  });

  it('check mode: after a problem a judgment panel appears, and ONE note is saved in data.checkNotes with mode "check"', async () => {
    makeApp();
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'));
    q('input[name="check-activity"][value="voice_reaction"]').click();
    click('.run-check');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    typeInto('.check-notes', '키 안내가 헷갈렸다');
    // problems in this session: the fitted volume; click through each one
    for (let guard = 0; guard < 20; guard += 1) {
      const el = await until(() => q('.start-problem') || q('.judgment-next') || (q('.block-continue') && !q('.block-continue').disabled && q('.block-continue')) || q('.face') || q('.check-done'), 'next step');
      if (el.className === 'start-problem') click('.start-problem');
      else if (el.className === 'judgment-next') click('.judgment-next');
      else if (el.className === 'block-continue') click('.block-continue');
      else if (el.className === 'face') { q('.face[data-value="2"]').click(); click('.participation-next'); }
      else break;
    }
    expect(q('.check-notes').value).toBe('키 안내가 헷갈렸다');
    click('.check-done');
    await dailyTail('점검 모드에서도 묻는다'); // part 4: the daily evaluation and the result card are also in check mode
    const [rec] = await storage.getRecords({ mode: 'check', kind: 'session' });
    expect(rec).toMatchObject({ userId: 'CHECK', mode: 'check', partial: false });
    expect(rec.data.evaluation).toEqual({ participation: 2 });
    expect((await storage.getRecords({ mode: 'check', kind: 'flow' }))[0].data.dailyEvaluation.text).toBe('점검 모드에서도 묻는다');
    expect(rec.data.checkNotes).toBe('키 안내가 헷갈렸다');
    expect(rec.data.units.length).toBeGreaterThan(0);
  });

  it('audio that cannot start (context stays suspended) shows a message and never starts the activity', async () => {
    makeApp();
    audioContext.resume = async () => {};
    enterCode('0000');
    await until(() => q('.settings'));
    q(`${VR} .sel`).click(); click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.error-next'), 'error');
    expect(q('.error-detail').textContent).toMatch(/소리를 재생할 수 없어요/);
    expect(q('.error').textContent).toMatch(/건너뛰어요/);
    expect(await storage.getRecords({ kind: 'session' })).toEqual([]); // nothing was recorded for the activity
    click('.error-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'x'); click('.daily-submit');
    await until(() => q('.results-open')); click('.results-open');
    await until(() => q('.result-card'));
    expect(q('.result-card').textContent).toContain('(오류 발생)');
    const [flow] = await storage.getRecords({ kind: 'flow' });
    expect(flow.data.plan[0]).toMatchObject({ status: 'failed' });
  });
});

describe('running the other finished activities through the screens (fake audio, instant waits)', () => {
  it('cheongbaek flags in test mode: guide -> block (no practice) -> saved record for TEST', async () => {
    makeApp();
    enterCode('0000');
    await until(() => q('.settings'));
    q('li[data-activity="cheongbaek_flags"] .sel').click();
    typeInto('li[data-activity="cheongbaek_flags"] .blocks', '1');
    typeInto('li[data-activity="cheongbaek_flags"] .items', '3');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await finishTestFlow('3'); // the demo app never shows practice screens: the guide leads straight to the block
    const [rec] = await storage.getRecords({ mode: 'test', activityId: 'cheongbaek_flags' });
    expect(rec).toMatchObject({ userId: 'TEST', partial: false, completedTrials: 3 });
    expect(rec.data.evaluation).toEqual({ participation: 3 });
    expect(rec.data.flow).toMatchObject({ order: 1 });
    expect(rec.data.units.filter((u) => !u.practice)).toHaveLength(3);
  });

  it('shape switch and instruction key can be picked in check mode and run to the judgment panel', async () => {
    for (const id of ['shape_direction_switch', 'instruction_key']) {
      makeApp();
      enterCode('0002');
      await until(() => q('input[name="check-activity"]'));
      q(`input[name="check-activity"][value="${id}"]`).click();
      click('.run-check');
      await until(() => q('.begin')); click('.begin');
      await until(() => q('.guide-ok')); click('.guide-ok');
      for (let guard = 0; guard < 6; guard += 1) {
        const el = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.judgment-next') || q('.check-done'), 'next');
        if (el.className === 'practice-ok') click('.practice-ok');
        else if (el.className === 'practice-done-ok') click('.practice-done-ok');
        else { expect(el.className).toBe('judgment-next'); break; }
      }
      expect(q('.judgment')).not.toBeNull();
      expect(q('.judgment').textContent).toMatch(/COR|OMI|SHT|CRJ/);
      click('.abort'); // available in check mode
    }
  });
});

describe('the daily flow through the screens (regular mode, fake audio, instant waits)', () => {
  it('code entry -> preference -> start screen -> activity -> block end with reward -> participation -> daily evaluation -> results -> home; records are saved per mode', async () => {
    makeApp({ personalization: createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] }) });
    typeInto('#participant-code', 'P777');
    click('.start');
    await until(() => q('input[name="preferred"]'), 'today');
    q('input[name="preferred"]').click();
    click('.start-today');
    await until(() => q('.begin'), 'activity start screen');
    expect(q('h2').textContent).toBe('청기백기');
    expect(q('.overview-blocks').textContent).toBe('오늘의 블록 : 4개');
    expect(q('.overview-minutes').textContent).toMatch(/^예상 시간 : \d+분$/);
    expect(q('.input-buttons').textContent).toContain('입력 버튼 :'); expect([...document.querySelectorAll('.input-buttons-text svg')].map((e) => e.dataset.key)).toEqual(['bu', 'bd', 'wu', 'wd']);
    expect(q('.device')).toBeNull(); expect(document.body.textContent).not.toContain('입력 장치'); expect(document.body.textContent).not.toContain('소리가 나오는 활동이에요');
    expect(q('.ready-line').textContent).toBe('준비되면 다음으로 버튼을 누르세요.'); expect(q('.begin').textContent).toBe('다음으로');
    expect(q('.ready-line').nextElementSibling).toBe(q('.begin')); // the button sits right under the sentence
    click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    for (let block = 1; block <= 3; block += 1) { // default volume: 4 blocks of 12; blocks 1-3 end with a reward message
      await until(() => q('.block-continue') && !q('.block-continue').disabled, `block ${block} end`);
      expect(q('.block-count').textContent).toBe(`${block} / 4`);
      expect(q('.reward').textContent).not.toContain('활동을 마쳤습니다');
      click('.block-continue');
    }
    await until(() => q('.block-continue') && q('.block-count').textContent === '4 / 4', 'last block end');
    await until(() => !q('.block-continue').disabled, 'button enabled after the reading time');
    expect(q('.reward').textContent).toBe('청기백기 활동을 마쳤습니다. 수고하셨습니다.'); // the last block shows the activity end message
    expect(q('.skip')).toBeNull(); // the mode buttons are hidden on this screen
    click('.block-continue');
    await until(() => q('.face'), 'participation');
    expect(root.textContent).toContain('이번 활동에 얼마나 적극적으로 참여했나요?');
    expect(q('.participation-next').disabled).toBe(true);
    q('.face[data-value="5"]').click();
    expect(q('.participation-next').disabled).toBe(false);
    click('.participation-next');
    await until(() => q('.daily-text'), 'daily evaluation');
    typeInto('.daily-text', '조금 어려웠어요');
    click('.daily-submit');
    await until(() => q('.results-open'), 'results ready');
    expect(root.textContent).toContain('오늘의 활동을 모두 마쳤어요');
    click('.results-open');
    await until(() => q('.result-next'), 'results');
    const { default: flags } = await import('../../src/config/activityScoreFlags.json');
    if (flags.useProvisionalActivityScoreWeights) expect(q('.result-card').textContent).toMatch(/^청기백기: \d+점$/); // the user switched the PROVISIONAL demo weights on
    else expect(q('.result-card').textContent).toBe('청기백기: 가중치 미설정'); // real weights are all 0
    expect(root.querySelectorAll('.result-card')).toHaveLength(1);
    click('.result-next');
    await until(() => q('.today-summary'), 'home');
    expect(q('.today-summary').textContent).toBe('오늘의 기록: 완료 활동 1개');
    expect(q('.streak').textContent).toBe('연속 참여 1일째');
    const [rec] = await storage.getRecords({ mode: 'regular', kind: 'session' });
    expect(rec).toMatchObject({ userId: 'P777', activityId: 'cheongbaek_flags', partial: false });
    expect(rec.data.evaluation).toEqual({ participation: 5 });
    const [flow] = await storage.getRecords({ mode: 'regular', kind: 'flow' });
    expect(flow.data).toMatchObject({ status: 'completed', dailyEvaluation: { text: '조금 어려웠어요' }, preference: { chosen: 'cheongbaek_flags' } });
    expect(await storage.getRecords({ mode: 'test' })).toEqual([]);
    click('.tab-records'); // 내 기록
    await until(() => q('.records-list'), 'my records');
    expect(q('.records-list').textContent).toMatch(/완료 활동 1개/);
  });
});

describe('block-end 계속하기 waits for the message (legacy: the voice must end first)', () => {
  it('the button is off until the wait ends, and on at once when there is nothing to wait for', async () => {
    let release;
    const wait = () => new Promise((r) => { release = r; });
    const holder = document.createElement('div');
    holder.append(...blockEndNodes({ completed: 1, total: 2, message: '수고하셨습니다.', enableAfterMs: 5000 }, () => {}, wait));
    const button = holder.querySelector('.block-continue');
    expect(button.disabled).toBe(true);
    release();
    await Promise.resolve(); await Promise.resolve();
    expect(button.disabled).toBe(false);
    const now = document.createElement('div');
    now.append(...blockEndNodes({ completed: 1, total: 2, message: 'x', enableAfterMs: 0 }, () => {}, wait));
    expect(now.querySelector('.block-continue').disabled).toBe(false);
  });
});
