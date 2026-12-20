// App screens and the flow between them. Start screen (participant code + hidden mode code) -> regular: "오늘의 활동";
// test / demo: settings screen; check: pick ONE activity -> run -> done.
import { budget } from '../activities/budgetConfig.js';
import { ACTIVITY_MODULES, hasModule } from '../activities/registry.js';
import { SessionAbortError, raceAbort } from '../activities/framework/clock.js';
import { defaultVolume } from '../activities/defaultVolume.js';
import { estimateSeconds, formatEstimate } from '../activities/timeBudget.js';
import { installLeaveGuard } from './leaveGuard.js';
import { createKeyGuide } from './keyGuide.js';
import { createTouchPad } from './touchPad.js';
import { setKeyNameOverrides } from './keyImages.js';
import { demoBundleBlocks, demoExtraBlocks } from '../demo/demoMode.js'; // DEMO build only: null otherwise
import { LIVENESS, dayLockHeld, heartbeatFresh, lockNameOf, makeIsLive, tryAcquireDayLock } from '../flow/dayLiveness.js';
import { installNumLockNotice } from './numLockNotice.js';
import { FLOW_KIND, USER_ABORT_REASON, dayOf, homeSummary, recordsList, recoverAbandoned, todayState } from '../flow/flowRecords.js';
import { foldRecords, planRestore } from '../flow/resume.js';
import { createFlowScreens } from '../flow/flowScreens.js';
import { createAuthScreens } from '../auth/screens.js';
import { createAccountScreens } from '../accounts/screens.js';
import { completedDays, getVisibleResults, getVisibleTrend, todayUnfinished } from '../results/visibleResults.js';
import { trendTabVisible } from '../results/visibility.js';
import { mergeById } from '../results/mergeRecords.js';
import { createResultsScreens } from '../results/screens.js';
import { AREAS, EXPERT_TABS, landingTab } from '../auth/roles.js';
import { createDesignerScreens } from '../designer/screens.js';
import { getActiveDesigner, setActiveDesigner } from '../designer/active.js';
import { loadPreset, seedDesignerFromPreset } from '../designer/seed.js';
import designerPreset from '../config/designerPreset.json';
import { retagRecord } from '../designer/retag.js';
import { createCounselorData } from '../counselor/data.js';
import { createCounselorScreens } from '../counselor/screens.js';
import { createServerCounselorData } from '../counselor/serverData.js';
import { createServerCounselorScreens } from '../counselor/serverScreens.js';
import { createGuardianScreens } from '../guardian/screens.js';
import { createFlowSounds, clipSeconds } from '../flow/flowSounds.js';
import { flowBehaviorsFor, runSession } from '../flow/sessionFlow.js';
import { createAudioPlayback, createInputDot, runActivity } from '../activities/framework/index.js';
import { createDevEntry } from '../dev/devEntry.js'; // DEV ENTRY: only used inside `if (import.meta.env.DEV)`, so production builds drop it
import { MODE_LABEL_KO, behaviorsFor, modeForCode, userIdFor, validateParticipantCode } from '../modes/modes.js';
import { itemsForActivity } from '../modes/personalization.js';
import { createSettingsModel } from '../modes/testSettings.js';
import { createSessionControls } from '../modes/sessionControls.js';
import { createDesignerStorage, exportRecords, exportToJson, downloadJson, readTextFile } from '../storage/index.js';
import inputConfig from '../config/inputMethod.json';
import { INPUT_METHODS, INPUT_METHOD_LABEL, chooseInput, createSpeechInput } from '../speech/index.js';
import { createSpeechCheckScreen } from './speechCheckScreen.js';
import { h, mount } from './dom.js';
import { createRunScreen } from './runScreen.js';

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {object} options.services { storage, personalization, getAudioContext(), createProvider(mode), clock, win, doc, activities, download? }
 */
// DEMO repo: no practice (연습) phase in any activity; the guide leads straight to the real blocks. The practice code and banks stay in place.
const NO_PRACTICE = true;

export function createApp({ root, services }) {
  const state = { token: 0, watchdog: null, mode: 'regular', participantCode: '', atStart: true, area: null, todayView: null, nextIsStart: false, run: null, flow: null, returnToStart: false, hadPush: false, inputMethod: inputConfig.method };
  const readyActivities = () => services.activities.filter((a) => a.status === 'ready');
  const nameOf = (id) => services.activities.find((a) => a.id === id)?.name ?? id;
  const flowScreens = createFlowScreens({ frame }); // function declarations are hoisted, so frame() is usable here
  // counselor screens: read-only, all reading in src/counselor/data.js (through the storage interface)
  const counselor = createCounselorScreens({
    frame, data: createCounselorData(services.storage), nameOf, download: (text) => (services.download ?? downloadJson)(text),
    copyText: services.copyText ?? ((text) => globalThis.navigator.clipboard.writeText(text)), now: () => (services.now ? services.now() : new Date()).toISOString(),
    getSettings: () => getActiveDesigner(), // the designer settings in force (the report re-scores with them; nothing is stored)
  });
  // step 7: on-device speech input (or keyboard); the "음성 인식 점검" screen on the start screen
  const speechInput = services.speech ?? createSpeechInput({ win: services.win });
  const speechCheck = createSpeechCheckScreen({ frame, speech: speechInput, onBack: () => showStart() });
  /** Test / demo / check mode may pick the input method on the settings screen; regular mode always uses src/config/inputMethod.json. */
  const inputSetting = (mode) => (mode === 'regular' || !inputConfig.keyboardOptionInTestModes ? inputConfig.method : state.inputMethod);
  const hasTextActivities = () => readyActivities().some((a) => ACTIVITY_MODULES[a.id]?.textInput);
  const inputMethodPicker = () => (hasTextActivities() && inputConfig.keyboardOptionInTestModes
    ? h('label', { class: 'input-method' }, '글자·음성 활동의 입력 방식 ', h('select', { class: 'input-method-select', onchange: (e) => { state.inputMethod = e.target.value; } },
      INPUT_METHODS.map((m) => h('option', { value: m, selected: m === state.inputMethod }, INPUT_METHOD_LABEL[m]))))
    : null);
  // designer mode (설계자 모드, step 10): the settings live in src/storage/designerStore.js; the ACTIVE version is loaded now and after every save / activation
  const session = services.session ?? null; // login session (production always has one; tests may run without = the old no-login start screen)
  const designerStore = session ? session.designerStore : (services.designerStore ?? createDesignerStorage());
  // First run: with no designer version yet, the preset (src/config/designerPreset.json) becomes version 1 when it holds values (EMPTY today = nothing happens).
  // A storage problem must never stop the app.
  Promise.resolve().then(() => (session || services.designerPreset === null ? null : seedDesignerFromPreset(designerStore, services.designerPreset ?? designerPreset)))
    .catch(() => {}).then(() => (session ? null : designerStore.getActiveDesignerSettings().then((doc) => setActiveDesigner(doc), () => {})));
  const designer = createDesignerScreens({
    frame: areaFrame, store: designerStore, preset: loadPreset(services.designerPreset ?? designerPreset).settings, recordsStorage: services.storage, download: (text, name) => (services.download ?? downloadJson)(text, name),
    readFile: services.readFile ?? readTextFile, now: () => (services.now ? services.now() : new Date()), onActiveChanged: (doc) => setActiveDesigner(doc), goHome: () => showStart(), canLeave: () => session?.user?.type !== 'expert',
    planStore: session?.planStore ?? null, canWritePlans: () => session?.mode === 'designer',
  });
  const confirmFn = services.confirm ?? ((message) => services.win.confirm(message));
  const history = services.win?.history;
  // timers go through wrappers (never a bare browser function stored in an object)
  const timers = services.timers ?? { set: (fn, ms) => globalThis.setTimeout(fn, ms), clear: (id) => globalThis.clearTimeout(id) };
  const WATCHDOG_MS = services.watchdogMs ?? 2000;

  // ---------------------------------------------------------------- shell: header (처음으로) + screen + bottom bar (test / demo / check only)
  // The bar buttons never take keyboard focus (tabindex -1, mousedown is cancelled), so the Space / Enter keys of the activities never press them.
  const barButton = (cls, label, onclick) => h('button', { type: 'button', class: cls, tabindex: '-1', onmousedown: (e) => e.preventDefault(), onclick }, label);
  // the fixed header: ← 이전 화면 (the `.back` link of the shown screen, lifted here by frame()), 처음으로, 로그아웃 (logged in only)
  let pageBack = null;
  let pendingTodayView = null; // 'full' (all done / normal: 홈 in the header) | 'resume' (only 이어서 하기) | null
  const goBackButton = barButton('back go-back', '← 이전 화면', () => { pageBack?.click(); });
  const goStartButton = barButton('go-start', '처음으로', () => requestStart());
  const goHomeButton = barButton('go-home', '홈', () => showHome()); // only on the 오늘의 활동 screen, where 처음으로 would sit
  // 활동 중단: regular mode, from the first activity start screen until the day ends: the ONE way out (처음으로 is hidden then). It sits next to 로그아웃 in the top row.
  // Keyboard safety: it never takes focus by itself (mousedown is cancelled, focus is dropped when a screen or an activity starts), and while an activity runs Space / Enter
  // pressed on it are swallowed, so a response key can never press it. It can be reached with Tab and then needs an explicit activation (between trials).
  const keysOnAbortDay = (e) => { if (state.run && (e.key === ' ' || e.key === 'Enter' || e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) e.preventDefault(); };
  const abortDayButton = h('button', { type: 'button', class: 'abort-day', onmousedown: (e) => e.preventDefault(), onkeydown: keysOnAbortDay, onkeyup: keysOnAbortDay, onclick: () => requestAbortDay() }, '활동 중단');
  const logoutButton = barButton('logout', '로그아웃', () => afterLogin(null));
  const header = h('header', { class: 'app-header', hidden: true }, goBackButton, goStartButton, goHomeButton, logoutButton, abortDayButton);
  const screen = h('div', { class: 'screen' });
  // DEV ENTRY (local development only; removed from production builds, see src/dev/devEntry.js). `services.devEntry === false` switches it off in tests.
  const dev = import.meta.env.DEV && services.devEntry !== false
    ? createDevEntry({ frame, actions: { regular: (id) => { state.mode = 'regular'; state.participantCode = id; showToday(); }, toLauncher: (open) => { if (state.flow) requestStart(); else open(); }, mode: (code) => startMode(modeForCode(code)), counselor: () => counselor.showList(), designer: () => designer.showHome(), exit: () => showStart() } })
    : null;
  const skipButton = barButton('skip', '건너뛰기', () => doSkip());
  const recordsButton = barButton('records', '기록', () => doRecords());
  const abortButton = barButton('abort', '중단', () => doAbort());
  const bar = h('div', { class: 'testbar', hidden: true, role: 'toolbar', 'aria-label': '테스트 도구' }); // the buttons are put in only in test / demo / check mode (regular mode has none)
  const debugLine = h('span', { class: 'debug-line', role: 'status' }, ''); // test modes only: says why a click could not act
  const panel = h('div', { class: 'overlay records-overlay', hidden: true });
  const syncSlot = h('div', { class: 'sync-slot', hidden: true });
  mount(root, ...(dev ? [dev.banner] : []), header, screen, bar, panel);

  // key-press feedback: the gray dot, while an activity is running (not on the guide, block-end, rating or note screens, not while a panel is open)
  // No gray dot on phones (touch-key mode: the touch key itself lights up instead) and never in the typed-answer activities.
  const NO_DOT_ACTIVITIES = new Set(['recall_answer', 'listening_in_noise', 'dictation']);
  const isTouchKeys = () => Boolean(services.win?.matchMedia?.('(pointer: coarse)')?.matches);
  const NAV_SCREEN = '.guide-ok, .block-continue, .participation-next, .check-done, .resume';
  const dot = services.win?.addEventListener
    ? createInputDot({ target: services.win, parent: root, timers, suppress: () => isTouchKeys() || NO_DOT_ACTIVITIES.has(state.run?.activityId), isActive: () => Boolean(state.run) && panel.hidden && !screen.querySelector(NAV_SCREEN) })
    : null;

  // closing the tab while an activity or a day is running asks the browser's confirm prompt; a Num Lock that is off (keypad digits) gets a notice
  installLeaveGuard({ win: services.win, isBusy: () => Boolean(state.flow || state.run) });
  const keyGuide = createKeyGuide(root); // the keys of the running activity (its own GUIDE_KEYS), shown after its guide screen was confirmed
  const touchPad = createTouchPad(root, { target: services.win }); // the same keys as touch buttons (touch screens only; sends the same key events)
  const guideShow = keyGuide.show; const guideHide = keyGuide.hide;
  keyGuide.show = (keys) => { guideShow(keys); touchPad.show(keys); }; keyGuide.hide = () => { guideHide(); touchPad.hide(); };
  const numLockBox = h('div', { class: 'numlock-notice', role: 'status', hidden: true });
  root.append(numLockBox);
  let numLockTimer = null;
  const numLock = installNumLockNotice({ win: services.win, isActive: () => Boolean(state.run), show: (text) => {
    numLockBox.replaceChildren(h('span', {}, text), h('button', { type: 'button', class: 'numlock-close link', tabindex: '-1', onclick: () => { numLockBox.hidden = true; } }, '닫기'));
    numLockBox.hidden = false;
    if (numLockTimer !== null) timers.clear(numLockTimer);
    numLockTimer = timers.set(() => { numLockBox.hidden = true; }, 15000);
  } });

  const advanceButton = () => screen.querySelector('[data-advance]');
  /** Which bar buttons apply right now. Not applicable = shown greyed (disabled), never removed. */
  function refreshChrome() {
    const testLike = state.mode !== 'regular' && !state.atStart;
    const loggedIn = Boolean(session?.user);
    const busy = Boolean(state.flow || state.run); // during an activity or a running day only 처음으로 (with its question) leaves
    header.hidden = Boolean(screen.querySelector('.login-form, .activate-form')) || (state.atStart && !loggedIn);
    const inDay = Boolean(state.flow) && state.mode === 'regular' && state.todayView === null; // the day's activities have started (every screen from the first start screen on)
    goStartButton.hidden = state.atStart || state.todayView !== null || (Boolean(state.flow) && state.mode === 'regular'); // not on the 오늘의 활동 screen (any of its three states), not while the day runs
    abortDayButton.hidden = !inDay;
    goHomeButton.hidden = state.todayView !== 'full'; // 홈 there, except while only 이어서 하기 is offered
    goBackButton.disabled = !pageBack || busy;
    logoutButton.hidden = !loggedIn; logoutButton.disabled = busy;
    bar.hidden = !testLike;
    root.classList.toggle('has-testbar', testLike);
    if (!testLike) { bar.replaceChildren(); return; }
    if (bar.childElementCount === 0) bar.append(skipButton, recordsButton, abortButton, debugLine);
    const b = behaviorsFor(state.mode);
    skipButton.disabled = !(b.skipButton && (advanceButton() || state.run));
    recordsButton.disabled = !b.recordsPanel;
    abortButton.disabled = !b.abortAllowed;
  }
  if (globalThis.MutationObserver) new globalThis.MutationObserver(refreshChrome).observe(screen, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });

  /** 건너뛰기: a waiting step -> go on to the next step of the flow (ASSUMPTION); otherwise the running problem is skipped. */
  function doSkip() {
    const next = advanceButton();
    if (next) { next.disabled = false; next.click(); return; }
    if (state.run) { state.run.controls.skip(); return; }
    debug('건너뛰기 클릭: 지금은 건너뛸 수 있는 단계가 없어요');
  }

  /** A click that could not act: console.error plus a small line in the bar (test modes only). */
  function debug(message) {
    console.error(`[AUDHAT] ${message}`);
    if (state.mode !== 'regular') debugLine.textContent = message;
  }

  function showPanel(title, value) {
    mount(panel, h('h3', {}, title), h('pre', { class: 'records-view' }, JSON.stringify(value, null, 2)),
      h('button', { type: 'button', class: 'records-close', tabindex: '-1', onclick: () => { panel.hidden = true; mount(panel); } }, '닫기'));
    panel.hidden = false;
  }
  /** 기록: any screen. A running problem is paused through the same path as before (the run screen shows the panel); otherwise it is shown here. */
  async function doRecords() {
    if (state.run) {
      state.run.controls.openRecords();
      if (state.run.controls.last.interrupted) return;
      showPanel('지금까지의 기록', state.run.controls.last.snapshot);
      return;
    }
    showPanel('이 모드에 저장된 기록', await services.storage.listRecords({ mode: state.mode }));
  }
  /** 중단: ends the flow (an activity that is running saves its partial record) and goes back; before any flow it just goes back. */
  function doAbort() {
    if (state.flow) { state.flow.abort(); armWatchdog('중단'); } else showStart();
  }

  /** If the flow does not stop within WATCHDOG_MS after an abort: save the partial record by force and go back to the start screen. */
  function armWatchdog(source) {
    const token = state.token;
    if (state.watchdog !== null) timers.clear(state.watchdog);
    state.watchdog = timers.set(() => { forceStop(token, source); }, WATCHDOG_MS);
  }
  async function forceStop(token, source) {
    if (token !== state.token || !state.flow) return; // it stopped by itself
    state.token += 1; // whatever the stuck flow does later is ignored
    debug(`${source} 클릭: 활동이 응답하지 않아 강제 종료`);
    try { await state.run?.forceSave?.(); } catch (error) { console.error('[AUDHAT] forced save failed', error); }
    state.run = null; keyGuide.hide(); state.flow = null; state.returnToStart = false; state.watchdog = null;
    showStart();
    if (state.mode === 'regular') debugLine.textContent = '';
  }
  /** 처음으로 (header and browser back): asks first while a flow is running. */
  async function requestStart() {
    if (state.flow) {
      if (!(await confirmFn('진행 중인 활동이 있어요. 그만하고 처음으로 돌아갈까요?'))) return;
      state.returnToStart = true;
      state.flow.abort();
      armWatchdog('처음으로');
      return;
    }
    showStart();
  }
  /** 중단 (regular mode, while the day runs): one question, then the day ends like any abort: what was recorded is kept (an activity that is running saves its partial record) and the 오늘의 활동 screen offers 이어서 하기. */
  let askingAbort = false;
  async function requestAbortDay() {
    if (!state.flow || askingAbort) return;
    askingAbort = true;
    try {
      if (!(await confirmFn('활동 중단: 지금까지 한 것은 저장되고, 나중에 이어서 할 수 있어요. 중단할까요?'))) return;
      if (!state.flow) return; // it ended while the question was open
      state.flow.abort();
      armWatchdog('중단');
    } finally { askingAbort = false; }
  }
  // Browser back must not leave the app by accident: one history entry is pushed when the start screen is left, and every back press
  // pushes it again and goes through the same "처음으로" question. While a regular-mode day runs it does nothing (the 중단 button is the way out).
  const onPop = () => { if (state.atStart) return; history.pushState({ audhat: true }, ''); if (state.flow && state.mode === 'regular') return; requestStart(); };
  if (history && services.win?.addEventListener) services.win.addEventListener('popstate', onPop);

  /** Wrap a screen with the mode banner: full-width for test, small corner label for demo. */
  function frame(...content) {
    const b = behaviorsFor(state.mode);
    leaveStartIfNeeded(state.nextIsStart);
    state.nextIsStart = false;
    state.todayView = pendingTodayView; pendingTodayView = null; // set by showToday just before it draws
    const main = h('main', { class: 'wrap' },
      b.banner === 'full' ? h('div', { class: 'banner banner-full' }, `${MODE_LABEL_KO[state.mode]} 모드`) : null,
      b.banner === 'corner' ? h('div', { class: 'banner banner-corner' }, `${MODE_LABEL_KO[state.mode]} 모드`) : null,
      ...content, session ? syncSlot : null); // the sync line sits at the end of every screen
    if (globalThis.document?.activeElement === abortDayButton) abortDayButton.blur(); // a new screen never leaves the focus on 활동 중단
    mount(screen, main);
    const backs = [...main.querySelectorAll('button.back')]; // the per-screen "back" link moves into the fixed header (its click handler stays on the detached element)
    pageBack = backs[0] ?? null;
    for (const b of backs) b.remove();
    refreshChrome();
    if (session) syncRefresh();
  }

  function leaveStartIfNeeded(isStart) {
    if (state.atStart && !isStart && history && !state.hadPush) { history.pushState({ audhat: true }, ''); state.hadPush = true; }
    state.atStart = isStart;
  }

  // ---------------------------------------------------------------- start
  function showStart() {
    state.mode = 'regular';
    state.nextIsStart = true;
    if (session) { if (session.user) showAreaHome(); else authScreens.showLogin(); return; }
    const error = h('p', { class: 'error', role: 'alert' }, '');
    const codeInput = h('input', { type: 'text', id: 'participant-code', placeholder: '참가자 코드', autocomplete: 'off', value: state.participantCode });
    const modeError = h('p', { class: 'error mode-error', role: 'alert' }, '');
    const modeInput = h('input', { type: 'password', id: 'mode-code', autocomplete: 'off', placeholder: '코드' });
    const modeBox = h('div', { class: 'mode-box', hidden: true }, modeInput,
      h('button', { type: 'button', class: 'mode-confirm', onclick: () => enterMode(modeInput, modeError) }, '확인'), modeError);
    frame(
      h('h1', {}, 'AUDHAT 웹'),
      h('p', { class: 'note' }, '모든 기록은 이 브라우저 안에서만 처리되며 서버로 전송되지 않습니다.'),
      h('label', {}, '참가자 코드 ', codeInput),
      h('button', { type: 'button', class: 'start', onclick: () => {
        if (dev?.isCode(codeInput.value)) { codeInput.value = ''; dev.openLauncher(); return; } // DEV ENTRY
        const check = validateParticipantCode(codeInput.value);
        if (!check.ok) { error.textContent = check.error; return; }
        state.participantCode = codeInput.value.trim();
        showToday();
      } }, '시작하기'),
      error,
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'mode-toggle link', onclick: () => { modeBox.hidden = !modeBox.hidden; } }, '테스트 모드'),
        h('button', { type: 'button', class: 'counselor-toggle link', onclick: () => counselor.showList() }, '상담가 화면'),
        h('button', { type: 'button', class: 'designer-toggle link', onclick: () => designer.showHome() }, '설계자 모드'),
        h('button', { type: 'button', class: 'speech-check link', onclick: () => speechCheck.show() }, '음성 인식 점검'),
        h('button', { type: 'button', class: 'export link', onclick: exportAll }, '기록 내보내기')),
      modeBox);
  }

  async function exportAll() {
    const doc = await exportRecords(services.storage);
    (services.download ?? downloadJson)(exportToJson(doc));
  }

  function enterMode(input, errorEl) {
    if (dev?.isCode(input.value)) { input.value = ''; dev.openLauncher(); return; } // DEV ENTRY
    const mode = modeForCode(input.value);
    if (!mode) { errorEl.textContent = '코드가 올바르지 않습니다.'; input.value = ''; return; }
    startMode(mode);
  }
  function startMode(mode) {
    state.mode = mode;
    if (mode === 'check') showCheckPicker(); else showSettings();
  }

  // ---------------------------------------------------------------- regular: 오늘의 활동
  async function showToday() {
    const userId = userIdFor('regular', state.participantCode);
    // a day left open by a closed tab / refresh becomes 'interrupted' first (the same recovery as the home screen), so the screen can offer 이어서 하기
    if (!state.flow && !state.run) { try { await recoverAbandoned(services.storage, userId, 'regular', { isLive: makeIsLive({ nowMs: clockMs(), othersHoldLock: await dayLockHeld(dayLocks(), lockNameOf(userId)) }) }); } catch (error) { console.error('[AUDHAT] recovery failed', error); } }
    const today = todayState(await flowRecordsOf(userId), dayOf(services.now ? services.now() : new Date()));
    if (today.state === 'done') { // 1: everything for today is completed: only the message (홈 is in the header: it leads to the 결과 tab)
      pendingTodayView = 'full';
      frame(h('h2', { class: 'today-done', role: 'status' }, '오늘 수행을 완료하였습니다.'));
      return;
    }
    if (today.state === 'resume') { // 2: cut off midway: one button; the same day record is opened again and runs from the cut-off activity (no extra buttons)
      const plan = today.record.data.plan;
      pendingTodayView = 'resume';
      frame(h('p', { class: 'resume-name' }, today.next ? `${nameOf(today.next.activityId)}부터 이어서 해요.` : '하루를 마무리해요.'),
        h('button', { type: 'button', class: 'resume-today', onclick: () => runPlan(plan.map((p) => { const blocks = demoBundleBlocks(p.activityId, today.record.data.allocation?.bundles?.[p.activityId]); return { activityId: p.activityId, ...(p.plannedBlocks >= 1 ? { volume: { blocks: p.plannedBlocks, itemsPerBlock: p.plannedItemsPerBlock } } : {}), ...(blocks ? { fixedBlocks: blocks } : {}) }; }), 'regular', userId, null, today.record) }, '이어서 하기'));
      return;
    }
    const todays = await services.personalization.getTodaysActivities(userId);
    const allocation = services.personalization.lastAllocation?.() ?? null; // the snapshot of the allocation, saved on the day-session record (data.allocation)
    let chosen = null;
    const startError = h('p', { class: 'start-error note', role: 'alert' }, '');
    const start = h('button', { type: 'button', class: 'start-today', disabled: true, onclick: async () => {
      startError.textContent = '';
      try {
        if (!todays.includes(chosen)) throw new RangeError('not in the list that is shown'); // the SAME list object that built the screen
        await services.personalization.onPreferenceSelected(userId, chosen, todays);
      } catch {
        // never a silent "nothing happens": say it in one line (the participant can pick again; the list is today's list)
        startError.textContent = '고른 활동을 오늘 시작할 수 없어요. 목록에서 다시 골라 주세요.';
        return;
      }
      const targetOf = (id) => allocation?.chosen?.find((c) => c.id === id)?.targetSeconds ?? null; // a day row with totalMinutes gives every activity a time target
      await runPlan(todays.map((id) => { const blocks = demoBundleBlocks(id, allocation?.bundles?.[id]); return { activityId: id, preferred: id === chosen, targetSeconds: targetOf(id), ...(blocks ? { fixedBlocks: blocks, volume: { blocks: blocks.length, itemsPerBlock: blocks[0].length } } : {}) }; }), 'regular', userId, { todays: [...todays], chosen, ...(allocation ? { allocation } : {}) });
    } }, '시작');
    pendingTodayView = 'full';
    frame(
      h('h2', {}, '오늘의 활동'),
      h('p', { class: 'today-pick' }, '오늘 가장 마음에 드는 활동을 골라주세요.'),
      h('ul', { class: 'list today-list' }, todays.map((id) => h('li', { class: 'card' },
        h('label', {}, h('input', { type: 'radio', name: 'preferred', value: id, onchange: () => { chosen = id; start.disabled = false; } }), ` ${nameOf(id)}`)))),
      startError,
      start);
  }

  // ---------------------------------------------------------------- test / demo: settings
  async function showSettings() {
    const provider = services.createProvider(state.mode);
    const itemStimulusS = {}; const capacities = {}; const clipSecs = {};
    const flowTable = await provider.flowSounds();
    for (const a of readyActivities()) {
      clipSecs[a.id] = clipSeconds(flowTable, a.id); // real clip lengths for the time estimate (null = assumed values)
      const mod = ACTIVITY_MODULES[a.id];
      const m = await mod.load(provider);
      itemStimulusS[a.id] = mod.itemStimulusS(m);
      capacities[a.id] = mod.capacity(m);
    }
    const model = createSettingsModel({ activities: readyActivities(), budget, itemStimulusS, capacities, clipSeconds: clipSecs });
    // The row elements, the 시작 button and the 처음으로 button are created ONCE and only updated in place. (A full re-draw on every change replaced the
    // button between the mouse press and release when a number field lost focus, so the first click on 시작 after typing a number was lost: found by
    // the browser test in step 9.)
    const rowEls = new Map();
    const runButton = h('button', { type: 'button', class: 'run-plan', onclick: () => runPlan(model.plan().map((p) => ({ activityId: p.activityId, volume: { blocks: p.blocks, itemsPerBlock: Math.max(1, Math.floor(p.items / p.blocks)) } })), state.mode, userIdFor(state.mode)) }, '시작');
    const backButton = h('button', { type: 'button', class: 'back link', onclick: showStart }, '처음으로');
    const picker = inputMethodPicker();
    const list = h('ul', { class: 'list settings' });
    const warningsBox = h('div', { class: 'warnings-box' });
    for (const r of model.rows) {
      const sel = h('input', { type: 'checkbox', class: 'sel', checked: r.selected, onchange: (e) => { model.setSelected(r.id, e.target.checked); update(); } });
      const blocks = h('input', { type: 'number', class: 'blocks', min: 1, max: 20, value: r.blocks, onchange: (e) => { model.setBlocks(r.id, e.target.value); update(); } });
      const items = h('input', { type: 'number', class: 'items', min: 1, max: 60, value: r.itemsPerBlock, onchange: (e) => { model.setItemsPerBlock(r.id, e.target.value); update(); } });
      const estimate = h('span', { class: 'estimate' }, '');
      const li = h('li', { class: 'card', 'data-activity': r.id },
        h('label', {}, sel, ` ${r.name}`),
        h('span', { class: 'row-controls' },
          h('button', { type: 'button', class: 'up', 'aria-label': '위로', onclick: () => { model.moveUp(r.id); update(); } }, '▲'),
          h('button', { type: 'button', class: 'down', 'aria-label': '아래로', onclick: () => { model.moveDown(r.id); update(); } }, '▼'),
          h('label', {}, '블록 ', blocks), h('label', {}, '블록당 문제 ', items), estimate));
      rowEls.set(r.id, { li, sel, blocks, items, estimate });
    }
    const update = () => {
      for (const r of model.rows) {
        const e = rowEls.get(r.id);
        e.sel.checked = r.selected; e.blocks.value = r.blocks; e.items.value = r.itemsPerBlock; e.estimate.textContent = `예상 ${formatEstimate(r.estimatedSeconds)}`;
      }
      // same elements, new order: only touched when the order really changed (detaching a row between mouse press and release also cancels a click)
      const wanted = model.rows.map((r) => rowEls.get(r.id).li);
      if (wanted.length !== list.children.length || wanted.some((li, i) => list.children[i] !== li)) list.replaceChildren(...wanted);
      const warnings = model.warnings();
      warningsBox.replaceChildren(...(warnings.length ? [h('ul', { class: 'warnings' }, warnings.map((w) => h('li', {}, w)))] : []));
      runButton.disabled = model.plan().length === 0;
    };
    const render = () => {
      update();
      frame(h('h2', {}, `${MODE_LABEL_KO[state.mode]} 모드 설정`), list, picker, warningsBox, runButton, backButton);
    };
    render();
  }

  // ---------------------------------------------------------------- check: one activity
  function showCheckPicker() {
    let chosen = null;
    const go = h('button', { type: 'button', class: 'run-check', disabled: true, onclick: () => runPlan([{ activityId: chosen }], 'check', userIdFor('check')) }, '점검 시작');
    frame(
      h('h2', {}, '점검 모드: 활동 하나를 고르세요'),
      inputMethodPicker(),
      h('ul', { class: 'list' }, readyActivities().map((a) => h('li', { class: 'card' },
        h('label', {}, h('input', { type: 'radio', name: 'check-activity', value: a.id, onchange: () => { chosen = a.id; go.disabled = false; } }), ` ${a.name}`)))),
      go,
      h('button', { type: 'button', class: 'back link', onclick: showStart }, '처음으로'));
  }

  // ---------------------------------------------------------------- run (the daily flow, src/flow/)
  const dayLocks = () => services.locks ?? globalThis.navigator?.locks ?? null;
  const clockMs = () => (services.now ? services.now() : new Date()).getTime();
  /** Without Web Locks: is an unfinished day of this participant still sending heartbeats (so it runs in another tab)? */
  async function storedDayIsLive(userId) {
    const rows = await services.storage.getRecords({ userId, mode: 'regular', kind: FLOW_KIND });
    return rows.some((r) => r.data.status === 'in_progress' && heartbeatFresh(r, clockMs()));
  }
  function showDayBlocked(userId) {
    frame(h('h2', {}, LIVENESS.blockedMessage), h('p', { class: 'day-blocked note', role: 'status' }, LIVENESS.blockedHelp),
      h('button', { type: 'button', class: 'back link', onclick: () => showHome(userId) }, '← 홈으로'));
  }
  async function runPlan(entries, mode, userId, preference = null, resume = null) {
    const behaviors = flowBehaviorsFor(mode);
    const myToken = state.token; // a forced stop (watchdog) bumps state.token; this run's late screen calls are then ignored
    const entryState = { audio: null, unlocking: null, screen: null };
    const ui = {
      showActivityStart: (info) => {
        return flowScreens.activityStart(info, () => {
          // the audio is unlocked INSIDE the click (browsers allow sound only after a gesture)
          entryState.audio = createAudioPlayback({ audioContext: services.getAudioContext() });
          entryState.unlocking = entryState.audio.unlock().then(() => null, (error) => error);
        });
      },
      // the reward / end phrase is spoken when the screen appears; 계속하기 turns on when the clip has ended (no clip: after the reading time)
      showBlockEnd: async (info) => {
        const sounds = entryState.sounds;
        const table = sounds && info.sound ? await sounds.lookup() : null;
        const ref = !table ? null : (info.sound.kind === 'end' ? table.end(info.sound.activityId) : table.reward(info.sound.phrase, info.sound.blockNumber));
        const enableAfterMs = ref?.durationMs ? ref.durationMs + 150 : info.enableAfterMs; // +150 ms: the clip starts about 50 ms late
        const playing = ref ? sounds.play(ref) : null;
        try { return await entryState.screen.showBlockEnd({ ...info, enableAfterMs }); } finally { (await playing)?.stop(); }
      },
      askParticipation: (info, signal) => raceAbort(entryState.screen.askParticipation(info), signal), // 중단 works on this question too
      askDailyEvaluation: () => flowScreens.dailyEvaluation(),
      showResultsReady: () => flowScreens.resultsReady(),
      showResults: (cards, _signal, visible) => flowScreens.results(cards, visible),
      showActivityError: (info) => {
        if (info.stack) console.error(`[AUDHAT] ${info.name} failed:`, info.stack); // test / demo / check only (the flow passes a stack only there)
        return flowScreens.activityError(info);
      },
    };
    for (const key of Object.keys(ui)) { // after a forced stop a late screen call must not paint over the start screen
      const original = ui[key];
      ui[key] = (...args) => (myToken !== state.token ? new Promise(() => {}) : original(...args));
    }
    const prepare = async (entry) => {
      if (!hasModule(entry.activityId)) throw new Error(`activity "${entry.activityId}" is not available yet`);
      const provider = services.createProvider(mode);
      const mod = ACTIVITY_MODULES[entry.activityId];
      if (!entry.fixedBlocks) { const extra = demoExtraBlocks(entry.activityId); if (extra) { entry.fixedBlocks = extra; entry.volume = { blocks: extra.length, itemsPerBlock: extra[0].length }; } } // DEMO: extra_* bundles
      const material = await mod.load(provider);
      const itemStimulusS = mod.itemStimulusS(material);
      const clips = clipSeconds(await provider.flowSounds(), entry.activityId);
      const volume = entry.volume ?? (() => {
        const f = defaultVolume(budget, entry.activityId, { itemStimulusS, capacity: mod.capacity(material), clips, targetSeconds: entry.targetSeconds ?? null });
        return { blocks: f.blocks, itemsPerBlock: itemsForActivity(f.itemsPerBlock, entry.activityId, entry.preferred ? entry.activityId : null) /* [ASSUMPTION] the extra goes on items per block; it is 0 by default */ };
      })();
      return { provider, mod, material, volume, estimatedSeconds: estimateSeconds(budget, entry.activityId, { ...volume, itemStimulusS, clips }) };
    };
    const runEntry = (entry, prepared, hooks) => runOne(entry, prepared, hooks, mode, userId, entryState);

    let outcome;
    // two-tab guard (regular mode): one tab at a time runs a participant's day. Web Locks when the browser has them, else the heartbeat of the stored day.
    state.dayLock?.release(); state.dayLock = null; // a lock left over from a day that was forced to stop in THIS tab
    if (mode === 'regular') {
      const lock = await tryAcquireDayLock(dayLocks(), lockNameOf(userId));
      if (!lock.ok || (!lock.supported && (await storedDayIsLive(userId)))) { lock.release?.(); showDayBlocked(userId); return; }
      state.dayLock = lock;
    }
    const flowAbort = new AbortController();
    state.flow = { abort: () => flowAbort.abort(new SessionAbortError('user')) };
    try {
      // this tab owns the lock, so only a fresh heartbeat (a tab that just crashed) protects another unfinished day from being marked interrupted
      await recoverAbandoned(services.storage, userId, mode, { isLive: makeIsLive({ nowMs: clockMs(), othersHoldLock: false }) });
      outcome = await runSession({ mode, userId, entries, preference, resume, storage: services.storage, nameOf, prepare, runEntry, ui, behaviors, rng: services.rng, signal: flowAbort.signal, ...(services.now ? { now: services.now } : {}), heartbeatMs: mode === 'regular' ? LIVENESS.heartbeatIntervalMs : 0 });
    } catch (error) {
      if (myToken !== state.token) return;
      state.flow = null;
      frame(h('h2', {}, '문제가 생겼어요'), h('p', { class: 'error' }, error.message), h('button', { type: 'button', class: 'home', onclick: showStart }, '처음으로'));
      return;
    } finally {
      if (state.dayLock && myToken === state.token) { state.dayLock.release(); state.dayLock = null; }
    }
    if (myToken !== state.token) return; // forced away by the watchdog: the screen belongs to someone else now
    if (state.watchdog !== null) { timers.clear(state.watchdog); state.watchdog = null; }
    state.flow = null;
    if (state.returnToStart) { state.returnToStart = false; showStart(); return; }
    if (outcome.aborted) { if (mode === 'regular') showToday(); else flowScreens.sessionEnd({}, showStart); } // regular: 중단 -> the 오늘의 활동 screen (이어서 하기)
    else if (behaviors.endsAt === 'home') showHome(userId);
    else showStart();
  }

  async function runOne(entry, prepared, hooks, mode, userId, entryState) {
    setKeyNameOverrides(entry.activityId === 'shape_direction_switch' ? { wu: '위', wd: '아래' } : {});
    const name = nameOf(entry.activityId);
    const audio = entryState.audio ?? createAudioPlayback({ audioContext: services.getAudioContext() });
    const unlockError = entryState.unlocking ? await entryState.unlocking : await audio.unlock().then(() => null, (e) => e);
    entryState.audio = null; entryState.unlocking = null;
    if (unlockError) {
      return { aborted: true, failed: true, error: new Error(`소리를 재생할 수 없어요. 브라우저의 소리 허용을 확인한 뒤 다시 시도해 주세요. (${unlockError.message})`) };
    }
    const { provider, mod, material } = prepared;
    const sounds = createFlowSounds({ provider, audio });
    entryState.sounds = sounds;
    // regular mode: an activity that was cut off (hooks.resumeOf = its session) continues from its interrupted block; what cannot be continued starts over as a new record
    const stimulusVersion = await provider.stimulusSetVersion(entry.activityId);
    let restore = null; let resumeInfo = null;
    if (hooks.resumeOf && mode === 'regular') {
      const prev = (await services.storage.getRecords({ userId, mode, kind: 'session' })).find((r) => r.sessionId === hooks.resumeOf);
      if (prev) {
        const plan = planRestore(prev, { stimulusSetVersion: stimulusVersion });
        const at = (services.now ? services.now() : new Date());
        const interruptedAt = prev.data?.endedAt ?? prev.recordedAt ?? null;
        const gap = interruptedAt ? at.getTime() - new Date(interruptedAt).getTime() : NaN;
        resumeInfo = { of: prev.sessionId, resumedAt: at.toISOString(), interruptedAt, gapMs: Number.isFinite(gap) ? Math.max(0, gap) : null,
          reason: prev.data?.interruptedReason ?? (prev.data?.status === 'aborted' ? USER_ABORT_REASON : null), supersededTrialIds: plan.supersededTrialIds, supersededCounts: plan.supersededCounts,
          fromBlock: plan.ok ? plan.fromBlock : 1, ...(plan.ok ? (plan.fromScratch ? { fromScratch: true } : {}) : { fallback: plan.fallback }) };
        if (plan.ok) restore = plan;
      }
    }
    const volume = restore ? restore.volume : prepared.volume; // the same volume and seed as the cut-off session: the same items come again
    const settings = restore ? restore.settings : mod.settings(); // and the settings it ran with
    // step 7: how the answer is entered (decided once per session; cloud recognition is never an option)
    let inputArgs = {};
    if (mod.textInput) {
      const setting = mod.keyboardOnly ? 'keyboard' : inputSetting(mode);
      const availability = setting === 'keyboard' ? null : await speechInput.availability();
      const permission = setting === 'keyboard' || !availability?.usable ? null : await speechInput.permission?.();
      const choice = chooseInput({ setting, availability, permission });
      inputArgs = { speech: speechInput, inputMode: choice.mode, inputInfo: { setting, reason: choice.reason, availabilityState: availability?.state ?? null } };
    }
    let ctxHolder = null;
    const controls = createSessionControls({ mode, ctxRef: () => ctxHolder });
    leaveStartIfNeeded(false);
    state.todayView = null; // the activity screen is not the 오늘의 활동 screen (처음으로 is back, 홈 is gone)
    mount(screen); // clear the previous screen
    const stage = h('main', { class: 'wrap' }, h('p', { class: 'error', role: 'alert' }, ''));
    const b = behaviorsFor(mode);
    if (b.banner !== 'none') stage.prepend(h('div', { class: `banner banner-${b.banner}` }, `${MODE_LABEL_KO[mode]} 모드`));
    const runRoot = h('section', { class: 'run' });
    stage.append(runRoot);
    screen.append(stage);
    const runUi = createRunScreen(runRoot, { controls, title: name, wait: services.wait ? (ms) => services.wait(ms) : undefined });
    entryState.screen = runUi;
    const mine = { activityId: entry.activityId, controls, forceSave: () => ctxHolder?.forceSave?.() };
    state.run = mine;
    if (globalThis.document?.activeElement === abortDayButton) abortDayButton.blur(); // an activity starting never has the focus on 활동 중단
    keyGuide.hide();
    numLock.reset();
    refreshChrome();
    const activity = mod.create({
      material, provider, volume, settings, keyTarget: services.win, wait: services.wait, ...inputArgs,
      ...(entry.fixedBlocks ? { fixedBlocks: entry.fixedBlocks } : {}), // DEMO bundle: also on a resume (the same items; the block to continue from comes from the restore)
      ...(restore ? { seed: restore.seed, noiseStart: restore.noiseStart } : {}),
      ui: {
        // the guide is spoken when the guide screen appears and stops when it is left (the 확인 button stays; no auto-start)
        showGuide: async (text, opts) => {
          const shown = runUi.showGuide(text, opts);
          const playing = sounds.lookup().then((table) => sounds.play(table.guide(entry.activityId)));
          try { return await shown; } finally { (await playing)?.stop(); if (state.run === mine) keyGuide.show(opts?.keys); }
        },
        showStatus: runUi.showStatus, openAnswer: runUi.openAnswer, waitReference: runUi.waitReference, showPracticeFeedback: runUi.showPracticeFeedback, showPracticeDone: runUi.showPracticeDone },
      // check mode: the panel shows the tags RE-DERIVED from what is recorded so far with the ACTIVE thresholds, and marks the units whose tags differ from the ones given at recording
      onJudgment: b.judgmentPanel ? (info) => {
        const snap = ctxHolder?.recorder.snapshot();
        let retag = null;
        if (snap) {
          const r = retagRecord({ activityId: entry.activityId, data: { units: snap.units, raw: snap.raw, presented: snap.presented, settings } });
          retag = { canRetag: r.canRetag, byId: Object.fromEntries(r.audit.map((a) => [a.id, a])) };
        }
        return runUi.showJudgment({ ...info, retag, focusLosses: (snap?.raw ?? []).filter((r) => r.type === 'focusLoss' && r.trialId === info.trialId) });
      } : undefined,
    });
    try {
      return await runActivity({
        activity, services: { clock: services.clock, audio, storage: services.storage, ui: { waitForResume: runUi.waitForResume, blockEnd: hooks.blockEnd }, doc: services.doc, win: services.win },
        identity: { userId, mode }, settings, stimulusSetVersion: stimulusVersion, noPractice: NO_PRACTICE, ...(services.now ? { now: services.now } : {}),
        signal: hooks.signal, extraData: resumeInfo ? { ...hooks.extraData, resume: resumeInfo } : hooks.extraData, captureFailure: true,
        ...(mode === 'regular' ? { volume, resume: restore ? { fromBlock: restore.fromBlock, restore: restore.restore, restorePoints: restore.restorePoints, skipPractice: restore.skipPractice } : null } : {}), // regular mode: what a later "continue" needs is saved
        shouldSave: ({ aborted }) => mode === 'regular' || b.abortAllowed || !aborted, // regular mode: a stopped activity keeps its partial record (it is continued later)
        getCheckNotes: () => controls.getCheckNotes(), onContext: (c) => { ctxHolder = c; },
        // the participation rating (if the mode has it), then check mode: the tester finishes the ONE note before the record is saved
        beforeSave: async ({ aborted }) => {
          const evaluation = await hooks.evaluate?.({ aborted });
          // check mode: the tester finishes the note after a normal end. After an abort (중단 / 처음으로) or an error nothing may wait: the note typed so far is saved.
          if (mode === 'check' && !aborted) await runUi.waitForNotes('활동이 끝났어요.');
          return evaluation;
        },
      });
    } catch (error) {
      return { aborted: true, failed: true, error };
    } finally {
      setKeyNameOverrides({});
      if (state.run === mine) { state.run = null; keyGuide.hide(); } // (a later run may own it already after a forced stop)
      refreshChrome();
    }
  }

  // ---------------------------------------------------------------- regular: home / my records
  const flowRecordsOf = (userId) => services.storage.getRecords({ userId, mode: 'regular', kind: FLOW_KIND });

  // ---------------------------------------------------------------- login session (services.session): login, role routing, management, sync line
  const copyText = services.copyText ?? ((text) => globalThis.navigator.clipboard.writeText(text));
  const authScreens = session ? createAuthScreens({
    frame, session, onLoggedIn: (u) => afterLogin(u), download: (text) => (services.download ?? downloadJson)(text),
    interceptId: import.meta.env.DEV && dev ? (value) => { if (!dev.isCode(value)) return false; dev.openLauncher(); return true; } : null, // DEV ENTRY
  }) : null;
  const accounts = session ? createAccountScreens({ frame: areaFrame, api: session.api, copyText, back: () => showAreaHome() }) : null;
  /** The participant's own screens (a client account in the activities area, regular mode): no account code, and the sync notice only while a problem exists. Staff screens keep the code. */
  const participantView = () => Boolean(session?.user?.type === 'client' && state.area === 'activities' && state.mode === 'regular');
  function syncRefresh() {
    const u = session?.user;
    if (!u) { syncSlot.hidden = true; syncSlot.replaceChildren(); return; }
    const participant = participantView();
    const line = u.type === 'client' ? authScreens.syncLine(session.syncStatus()) : null; // null = nothing to say (normal state)
    mount(syncSlot, line, participant || state.area === 'counselor' || state.area === 'issuer' ? null : h('span', { class: 'who' }, u.code));
    syncSlot.hidden = Boolean(state.run) || syncSlot.childElementCount === 0; // nothing in it = no space reserved
  }
  session?.onSyncChange(syncRefresh);
  async function boot() {
    frame(h('p', { role: 'status' }, '불러오는 중…'));
    const r = await session.restore();
    if (r.user) afterLogin(r.user); else authScreens.showLogin(r.offline ? '서버에 연결할 수 없어요. 연결을 확인한 뒤 다시 열어 주세요.' : '');
  }
  async function afterLogin(user) {
    if (!user) { lastExpertTab = null; await session.logout(); syncRefresh(); authScreens.showLogin(); return; }
    syncRefresh();
    showAreaHome();
  }
  /** Where the account starts: client = activities, admin = admin screens, caregiver = the read-only guardian screen (src/guardian), expert = the landing tab (last used tab of this page, else 상담자 → 설계자 → 계정 발급). */
  function showAreaHome() {
    const r = session.route();
    if (r.kind === 'tabs') enterExpertTab(landingTab(session.user.modes, lastExpertTab));
    else if (r.kind === 'area') enterArea(r.area);
    else authScreens.showLogin('이 계정으로 할 수 있는 일이 없어요. 관리자에게 문의해 주세요.');
  }
  function enterArea(area) {
    state.mode = 'regular'; state.area = area;
    if (area === 'activities') { state.participantCode = session.user.code; syncRefresh(); showToday(); return; }
    if (area === 'caregiver') { syncRefresh(); createGuardianScreens({ frame, api: session.api, now: () => (services.now ? services.now() : new Date()).toISOString() }).show(); return; } // 보호자 모드: read-only (src/guardian)
    showStaffHome(area);
  }
  // an expert's three modes are tabs (상담 모드 · 설계 모드 · 계정 발급); the tab picks the acting mode, which is sent with every request. The last tab is remembered in memory only (not on this device).
  let lastExpertTab = null;
  /** The tab bar of an expert's screens (not shown in the test / demo / check modes or while an activity runs). */
  function expertTabs() {
    const u = session?.user;
    if (u?.type !== 'expert' || state.mode !== 'regular' || !EXPERT_TABS.includes(state.area)) return null;
    return h('div', { class: 'frame-top-tabs expert-tabs', role: 'tablist', 'aria-label': '전문가 화면' },
      EXPERT_TABS.filter((m) => u.modes.includes(m)).map((m) => h('button', { type: 'button', class: `frame-tab expert-tab tab-${m}`, role: 'tab', 'aria-selected': String(state.area === m), onclick: () => { if (state.area !== m) enterExpertTab(m); } }, AREAS[m])));
  }
  function areaFrame(...content) { return frame(expertTabs(), ...content); }
  async function enterExpertTab(mode) {
    if (!(await session.setMode(mode))) { authScreens.showLogin('이 계정으로 할 수 있는 일이 없어요. 관리자에게 문의해 주세요.'); return; }
    if (!session.user?.modes?.includes(mode)) return; // the account changed while the mode was being set (a refused request re-read it and the tabs follow the account)
    lastExpertTab = mode; state.mode = 'regular'; state.area = mode; syncRefresh();
    if (mode === 'counselor') serverCounselor.showList();
    else if (mode === 'designer') { session.useDesignerScope('designer'); Promise.resolve(designer.showHome()).catch(() => {}); }
    else accounts.showIssue();
  }
  // B2a: the counselor area reads the linked subjects from the server (read-only; notes and exclusion marks are the only writes)
  const serverCounselor = session ? createServerCounselorScreens({
    frame: areaFrame, data: createServerCounselorData({ api: session.api }), now: () => (services.now ? services.now() : new Date()).toISOString(),
    print: () => (services.print ?? (() => globalThis.print()))(),
    back: () => showAreaHome(), hasBack: () => false,
  }) : null;
  function showStaffHome(area) {
    session.useDesignerScope(area === 'admin' ? 'system' : 'designer');
    const btn = (cls, label, fn) => h('li', { class: 'card' }, h('button', { type: 'button', class: cls, onclick: fn }, label));
    areaFrame(h('h2', {}, AREAS[area]), h('ul', { class: 'list' },
      btn('go-accounts', '계정 관리 (전문가 코드 만들기)', () => accounts.showAdmin()), btn('go-links', '내담자 관리 (담당 전문가·연결)', () => accounts.showSubjects({ admin: true })),
      btn('go-designer', '전체 기본 설정(설계자 화면)', () => { session.useDesignerScope('system'); Promise.resolve(designer.showHome()).catch(() => {}); /* a refused request (403) re-reads the account, see onAccountChanged */ }),
      btn('go-test', '테스트 모드', () => startMode('test')), btn('go-demo', '시연 모드', () => startMode('demo')), btn('go-check', '점검 모드', () => startMode('check')),
      btn('go-backup', '이 기기의 기록 백업', () => authScreens.backup())));
  }

  /** The raw record export is for staff and the dev entry; a logged-in client does not get it on the home screen. */
  const canExportRaw = () => session?.user?.type !== 'client';
  async function showHome(userId = userIdFor('regular', state.participantCode)) {
    state.mode = 'regular';
    if (!state.flow && !state.run) { try { await recoverAbandoned(services.storage, userId, 'regular', { isLive: makeIsLive({ nowMs: clockMs(), othersHoldLock: await dayLockHeld(dayLocks(), lockNameOf(userId)) }) }); } catch (error) { console.error('[AUDHAT] recovery failed', error); } } // a day left open by a closed tab becomes 'interrupted'
    const records = await flowRecordsOf(userId);
    flowScreens.home({ userId, summary: homeSummary(records), hasRecords: records.length > 0 }, {
      onToday: showToday, onRecords: () => showRecords(userId), onResults: () => showResultsTab(userId), onExport: canExportRaw() ? exportAll : null,
    });
  }

  // ---------------------------------------------------------------- 결과 tab: scores of COMPLETED days only, as far as the designer setting allows
  const resultsScreens = createResultsScreens({ frame });
  /** The participant's own records: this device + the server (server wins on a conflict); offline = this device only. */
  async function myRecords(userId) {
    const local = await services.storage.getRecords({ userId });
    const server = session ? await session.myRecords() : null;
    return mergeById(local, server ?? []);
  }
  async function showResultsTab(userId) {
    state.mode = 'regular';
    const records = foldRecords(await myRecords(userId)); // a continued day is one day; superseded (continued) sessions are left out
    const settings = getActiveDesigner();
    const today = new Date((services.now ? services.now() : new Date()).getTime() + 9 * 3600000).toISOString().slice(0, 10);
    const days = completedDays(records);
    resultsScreens.showResults({
      today, days, unfinishedToday: todayUnfinished(records, today), trend: getVisibleTrend({ records, settings }), trendEnabled: trendTabVisible('regular', settings),
      getDay: (id) => getVisibleResults({ dayRecord: records.find((r) => r.id === id), records, settings }),
      back: () => showHome(userId),
    });
  }

  async function showRecords(userId) {
    flowScreens.records({ list: recordsList(await flowRecordsOf(userId)) }, { onHome: () => showHome(userId) });
  }

  return { start: () => (session ? boot() : showStart()), accountChanged: () => { lastExpertTab = null; state.nextIsStart = true; syncRefresh(); showAreaHome(); }, sessionLost: (m) => { state.nextIsStart = true; syncRefresh(); authScreens.showLogin(m); }, state, dispose: () => { services.win?.removeEventListener?.('popstate', onPop); dot?.stop(); } };
}
