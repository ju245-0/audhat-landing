// The screen shown while voice reaction runs: status text, reference replay, mode controls (Skip / 기록 / 중단),
// records panel, judgment panel (check mode) and the single check-mode note. Minimal plain UI, Korean text.
import { blockEndNodes, participationNodes } from '../flow/flowScreens.js';
import { h, mount } from './dom.js';
import { keyChip, keyRow } from './keyImages.js';
import { attrsText, keyLabel, trialSummary } from './judgmentSummary.js';

const STATUS_TEXT = {
  reference: '목표 목소리를 들어 보세요.',
  playing: '대화를 듣고, 목소리가 바뀌면 O 또는 X 버튼을 누르세요.',
  between: '', // (step 5 part 10) no rest message between problems any more
  skipped: '이 문제를 건너뛰었어요.',
};

const tagText = (u) => u.tags.join('+');

/**
 * @param {HTMLElement} root
 * @param {object} options
 * @param {object} options.controls   from createSessionControls (available(), skip(), openRecords(), abort(), setCheckNotes())
 * @param {string} options.title      activity name
 */
export function createRunScreen(root, { controls, title, wait }) {
  const available = controls.available();
  const status = h('p', { class: 'status', 'aria-live': 'polite' }, '');
  const area = h('div', { class: 'run-area' });
  const overlay = h('div', { class: 'overlay', hidden: true });
  const notes = available.checkNotes
    ? h('textarea', { class: 'check-notes', rows: 4, placeholder: '사용하며 느낀 점(불편한 점, 결과에 대한 것 등)을 자유롭게 적어 주세요. 세션 전체에 대한 메모 하나입니다.', oninput: (e) => controls.setCheckNotes(e.target.value) })
    : null;
  // the 건너뛰기 / 기록 / 중단 buttons live in the app-level bar (src/ui/app.js), visible on every screen of the test modes
  mount(root, h('h2', {}, title), status, area, notes, overlay);

  const showOverlay = (...nodes) => { overlay.hidden = false; mount(overlay, ...nodes); };
  const hideOverlay = () => { overlay.hidden = true; mount(overlay); };
  const clickPromise = (label, cls = 'next') => new Promise((resolve) => {
    area.append(h('button', { type: 'button', class: cls, 'data-advance': '', onclick: (e) => { e.target.remove(); resolve(); } }, label));
  });

  return {
    /** framework ui: called when a problem was interrupted. A records panel stays until closed; other reasons ask for a click. */
    async waitForResume(reason) {
      if (reason === 'records_panel') {
        return new Promise((resolve) => {
          showOverlay(
            h('h3', {}, '지금까지의 기록'),
            h('pre', { class: 'records-view' }, JSON.stringify(controls.last?.snapshot ?? null, null, 2)),
            h('p', { class: 'note' }, '닫으면 현재 문제가 처음부터 다시 시작돼요.'),
            h('button', { type: 'button', class: 'close', onclick: () => { hideOverlay(); resolve(); } }, '닫고 계속하기'));
        });
      }
      return new Promise((resolve) => {
        showOverlay(h('p', {}, '화면이 가려졌거나 다른 창으로 이동해서 현재 문제를 처음부터 다시 시작해요.'),
          h('button', { type: 'button', class: 'resume', 'data-advance': '', onclick: () => { hideOverlay(); resolve(); } }, '계속하기'));
      });
    },
    /** activity ui */
    /** keys: [ids] of the buttons the activity uses; they are shown as key images under the text. */
    showGuide(text, { keys = [] } = {}) {
      mount(area, h('p', { class: 'guide' }, text), keys.length ? h('div', { class: 'guide-keys' }, keys.map((k) => keyChip(k, { size: 48 }))) : null);
      status.textContent = '';
      return clickPromise('확인', 'guide-ok');
    },
    showStatus(phase, info = {}) {
      status.textContent = info.text ?? (STATUS_TEXT[phase] ?? '');
      if (phase !== 'reference') area.replaceChildren();
    },
    waitReference({ canReplay }) {
      return new Promise((resolve) => {
        const buttons = [];
        if (canReplay) buttons.push(h('button', { type: 'button', class: 'replay', onclick: () => { area.replaceChildren(); resolve('replay'); } }, '다시 듣기 (한 번만)'));
        buttons.push(h('button', { type: 'button', class: 'start-problem', 'data-advance': '', onclick: () => { area.replaceChildren(); resolve('start'); } }, '시작'));
        mount(area, ...buttons);
      });
    },
    /**
     * Step 7: the answer box of the text / speech activities. mode 'keyboard' = a text field; 'speech' = a live text of what the on-device
     * recognizer hears (no microphone data is ever shown or kept: only text). Enter / the button ends the answer (src/activities/answerCapture.js).
     * Returns { element, setInterim(text), setStatus(text), onSubmit(cb), close() }.
     */
    openAnswer({ mode, prompt, notice = null, submitLabel = null, countdown = false, maxMs = 0 }) {
      status.textContent = '';
      const keyboard = mode === 'keyboard';
      const live = h('p', { class: 'answer-interim', 'aria-live': 'polite' }, keyboard ? '' : '듣고 있어요…');
      const note = h('p', { class: 'answer-status', role: 'status' }, '');
      const input = keyboard ? h('input', { type: 'text', class: 'answer-input', autocomplete: 'off', lang: 'ko', 'aria-label': '답 입력' }) : null;
      let submit = () => {};
      const button = h('button', { type: 'button', class: 'answer-submit', tabindex: '-1', onmousedown: (e) => e.preventDefault(), onclick: () => submit() }, keyboard ? (submitLabel ?? '제출 (엔터)') : '다 말했어요 (엔터)');
      // Visual only: a bar that empties over the answer window (maxMs = the activity's answerWindowS); nothing is scored or recorded from it.
      let bar = null;
      if (countdown && maxMs > 0) {
        const fill = h('div', { class: 'answer-countdown-fill' });
        fill.style.transition = `width ${maxMs}ms linear`;
        bar = h('div', { class: 'answer-countdown', role: 'presentation', 'aria-hidden': 'true' }, fill);
        const empty = () => { fill.style.width = '0%'; };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(empty)); else setTimeout(empty, 0);
      }
      mount(area, bar, notice ? h('p', { class: 'answer-notice', role: 'status' }, notice) : null, prompt ? h('p', { class: 'answer-prompt' }, prompt) : null, keyboard ? input : live, note, button);
      input?.focus?.();
      return {
        element: input,
        setInterim: (text) => { if (!keyboard) live.textContent = text === '' ? '듣고 있어요…' : text; },
        setStatus: (text) => { note.textContent = text; },
        onSubmit: (cb) => { submit = cb; },
        close: () => { area.replaceChildren(); },
      };
    },
    /** Daily flow: the block-end screen (count, reward message, 계속하기). The mode buttons are hidden while it is shown (legacy: only during the activity). */
    showBlockEnd(info) {
      status.textContent = '';
      return new Promise((resolve) => {
        mount(area, ...blockEndNodes(info, () => { area.replaceChildren(); resolve(); }, wait));
      });
    },
    /** Daily flow: the participation rating after the activity; resolves with 1-5 (the participant's own answer). */
    askParticipation({ name }) {
      status.textContent = '';
      return new Promise((resolve) => { mount(area, ...participationNodes(name, (value) => { area.replaceChildren(); resolve(value); })); });
    },
    /** Practice answers (shown after practice; practice is never scored). */
    showPracticeFeedback(card) {
      if (Array.isArray(card)) { // plain text lines (old form)
        mount(area, h('h3', {}, '연습 정답'), h('ul', { class: 'practice-answers' }, card.map((l) => h('li', {}, l))));
        return clickPromise('확인', 'practice-ok');
      }
      // card = { title, items: [{ label, pressed: [key ids], expected: [key ids], correct: boolean, expectedNone?: text }] }
      status.textContent = '';
      mount(area, h('h3', {}, card.title ?? '연습 결과'), ...card.items.map((it) => h('div', { class: `practice-item ${it.correct ? 'right' : 'wrong'}` },
        h('p', { class: 'practice-label' }, it.label),
        h('p', {}, h('span', { class: 'row-title' }, '내가 누른 키: '), keyRow(it.pressed, { none: '누르지 않음' })),
        h('p', {}, h('span', { class: 'row-title' }, '정답 키: '), keyRow(it.expected, { none: it.expectedNone ?? '누르지 않기' })),
        h('p', { class: `mark ${it.correct ? 'ok' : 'bad'}`, role: 'status' }, it.correct ? '✔ 맞았어요' : '✘ 틀렸어요'))));
      return clickPromise('확인', 'practice-ok');
    },
    /** After the last practice problem. */
    showPracticeDone() {
      status.textContent = '';
      mount(area, h('p', { class: 'practice-done' }, '연습이 끝났습니다. 본 문제를 시작합니다.'));
      return clickPromise('확인', 'practice-done-ok');
    },
    /** check mode: after each problem show tags per unit, key events with times and the window values used. */
    showJudgment({ trialId, units: recordedUnits, presses, onsets, windows, focusLosses = [], answer = null, retag = null }) {
      // tags shown = re-derived with the active thresholds (when the recorded data allows it); the ones given at recording are marked when they differ
      const units = recordedUnits.map((u) => (retag?.byId?.[u.id] ? { ...u, tags: retag.byId[u.id].tags, tagsAtRecording: retag.byId[u.id].tagsAtRecording, changed: retag.byId[u.id].changed } : u));
      const changedCount = units.filter((u) => u.changed).length;
      return new Promise((resolve) => {
        showOverlay(
          h('h3', {}, `문제 ${trialId} 판정`),
          h('p', { class: 'judgment-summary judgment-wrap' }, trialSummary({ trialId, units, presses, onsets, answer })), // one plain-Korean line (step 9)
          retag ? h('p', { class: `retag-line${changedCount ? ' judgment-retag' : ''}` }, retag.canRetag ? (changedCount ? `기준값을 적용해 다시 만든 태그가 기록 당시와 다른 단위가 ${changedCount}개 있어요.` : '기준값을 적용해 다시 만든 태그가 기록 당시와 같아요.') : '원자료가 없어서 기록 당시 태그 그대로예요.') : null,
          h('table', { class: 'judgment' },
            h('thead', {}, h('tr', {}, ['단위', '태그', '반응시간(ms)', '상세'].map((t) => h('th', {}, t)))),
            h('tbody', {}, units.map((u) => h('tr', {},
              h('td', {}, u.id), h('td', { class: u.changed ? 'judgment-retag' : '' }, tagText(u) + (u.changed ? ` (기록 당시: ${u.tagsAtRecording.join('+')})` : '')), h('td', {}, u.measures.rt_ms === null || u.measures.rt_ms === undefined ? '-' : Math.round(u.measures.rt_ms)),
              h('td', { class: 'judgment-wrap' }, attrsText(u.attrs)))))),
          answer ? h('div', { class: 'judgment-answer' },
            h('h4', {}, '답 (글자만 저장되고, 소리는 저장되지 않아요)'),
            h('p', {}, `입력 방식: ${answer.inputMode === 'speech' ? '음성(기기 안 인식)' : '키보드'}`),
            h('p', { class: 'answer-text' }, `인식된/입력한 글: ${answer.text === '' ? '(없음)' : answer.text}`),
            answer.original ? h('p', {}, `원문: ${answer.original}`) : null,
            answer.status ? h('p', {}, `판정: ${answer.status}${answer.errorType ? ` / ${answer.errorType}` : ''}`) : null,
            answer.errors ? h('p', {}, `오류: ${answer.errors.length === 0 ? '없음' : answer.errors.join(', ')}`) : null) : null,
          presses.length > 0 || !answer ? h('h4', {}, '키 입력(시각, ms)') : null,
          presses.length > 0 || !answer ? h('ul', { class: 'key-events' }, presses.map((p) => h('li', {}, `${keyLabel(p.key)}  @ ${Math.round(p.timeStamp)}`))) : null,
          focusLosses.length ? h('p', { class: 'focus-loss-note' }, `창 포커스를 잃음 ${focusLosses.length}번 (${focusLosses.map((f) => f.reason).join(', ')}) — 진행에는 영향 없음`) : null,
          h('h4', {}, '소리 시작 시각(ms)'),
          h('p', {}, onsets.map((t) => Math.round(t)).join(', ')),
          h('h4', {}, '사용한 창 값(ms)'),
          h('pre', { class: 'judgment-wrap' }, JSON.stringify(windows, null, 2)),
          h('button', { type: 'button', class: 'judgment-next', 'data-advance': '', onclick: () => { hideOverlay(); resolve(); } }, '다음'));
      });
    },
    /** check mode: show the end of the run and wait until the tester presses the button (the note is saved with the record). */
    waitForNotes(text) {
      status.textContent = `${text} 메모를 확인한 뒤 아래 버튼을 눌러 저장하세요.`;
      area.replaceChildren();
      return new Promise((resolve) => area.append(h('button', { type: 'button', class: 'check-done', 'data-advance': '', onclick: () => { area.replaceChildren(); resolve(); } }, '메모 저장하고 끝내기')));
    },
    finish(text) { status.textContent = text; area.replaceChildren(); },
  };
}
