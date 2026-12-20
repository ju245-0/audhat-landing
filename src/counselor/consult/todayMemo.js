// Today Memo: the counselor's live note-taking panel (one per participant). Autosave: about 2 seconds after the last key, and at once on blur / tab switch / page leave.
// Every save is a NEW append-only version on the server (nothing is overwritten or deleted). Typing is NEVER blocked: the boxes are never disabled, a failed save keeps the text
// and retries by itself. The controller keeps its own element, so the caller can move the same element into a new screen without losing what was typed.
import { h } from '../../ui/dom.js';
import { isDay } from './model.js';

export const MEMO_LABELS = Object.freeze({ story: '보호자·참가자 이야기', opinion: '상담가 소견', prescription: '이번 주 처방' });
export const MEMO_STATUS = Object.freeze({ saving: '저장 중', saved: '저장됨', failed: '저장 실패' });
export const MEMO_MAX = 5000;
const FIELDS = Object.keys(MEMO_LABELS);
const keyOf = (date, f) => JSON.stringify([date, f.story, f.opinion, f.prescription]);

/**
 * @param {object} o
 * @param {string} o.code  participant
 * @param {{saveConsultation: Function}} o.data
 * @param {string} o.today  YYYY-MM-DD (the default 상담일)
 * @param {Array} o.current  current versions of the consult dates ([{ consultDate, memo }])
 * @param {(saved: object) => void} [o.onSaved]  called with the server's answer after each stored version
 */
export function createTodayMemo({ code, data, today, current = [], onSaved = () => {}, debounceMs = 2000, retryMs = 5000, timers = { set: (f, ms) => globalThis.setTimeout(f, ms), clear: (t) => globalThis.clearTimeout(t) } }) {
  let known = new Map(current.map((c) => [c.consultDate, c.memo])); // consult date -> the content that is saved on the server
  let date = today;
  const fields = { story: '', opinion: '', prescription: '' };
  let savedKey = null; // key of what the server holds for `date` (null = nothing saved for that date)
  let debounce = null; let retry = null; let inFlight = null; let destroyed = false;

  const loadDate = (d) => { // put the saved content of date `d` into the boxes
    const m = known.get(d);
    for (const f of FIELDS) fields[f] = m?.[f] ?? '';
    savedKey = m ? keyOf(d, m) : null;
    syncBoxes();
  };
  const emptyKey = (d) => keyOf(d, { story: '', opinion: '', prescription: '' });
  const dirty = () => isDay(date) && keyOf(date, fields) !== (savedKey ?? emptyKey(date)); // an untouched empty date is not worth a version

  const status = h('span', { class: 'memo-status', role: 'status', 'aria-live': 'polite' }, '');
  const say = (t) => { status.textContent = t; };
  const dateInput = h('input', { type: 'date', class: 'memo-date', id: `memo-date-${code}`, value: today, 'aria-label': '상담일', onchange: () => changeDate(dateInput.value) });
  const boxes = Object.fromEntries(FIELDS.map((f) => [f, h('textarea', { class: `memo-box memo-${f}`, id: `memo-${f}-${code}`, rows: 5, maxlength: String(MEMO_MAX), 'aria-label': MEMO_LABELS[f],
    oninput: () => { fields[f] = boxes[f].value; schedule(); }, onblur: () => { flush(); } })]));
  function syncBoxes() { dateInput.value = date; for (const f of FIELDS) boxes[f].value = fields[f]; }

  const clearTimers = () => { if (debounce !== null) { timers.clear(debounce); debounce = null; } };
  function schedule() {
    if (destroyed) return;
    clearTimers();
    if (retry !== null) { timers.clear(retry); retry = null; }
    if (dirty()) debounce = timers.set(() => { debounce = null; save(); }, debounceMs);
  }
  function save() {
    if (destroyed || !dirty()) return Promise.resolve();
    if (inFlight) return inFlight; // one request at a time; whatever was typed meanwhile is sent right after (see finally)
    const sentDate = date; const sent = { ...fields }; const sentKey = keyOf(sentDate, sent);
    say(MEMO_STATUS.saving);
    inFlight = (async () => {
      try {
        const r = await data.saveConsultation(code, { consultDate: sentDate, ...sent });
        known.set(sentDate, sent);
        if (date === sentDate) savedKey = sentKey;
        onSaved(r);
        say(MEMO_STATUS.saved);
      } catch {
        say(MEMO_STATUS.failed); // the text stays in the boxes; try again by itself
        if (!destroyed) retry = timers.set(() => { retry = null; save(); }, retryMs);
      } finally {
        inFlight = null;
        if (!destroyed && retry === null && dirty()) schedule(); // typed while the request was away
      }
    })();
    return inFlight;
  }
  /** Save now if something changed (blur, tab switch, leaving the page). Resolves when the request is done. */
  function flush() { clearTimers(); return save(); }
  async function changeDate(next) {
    if (!isDay(next)) { dateInput.value = date; return; }
    await flush(); // the old date's text is saved first, then the boxes show the new date's saved content
    if (inFlight) await inFlight;
    date = next; loadDate(date); say('');
  }
  loadDate(date);

  const el = h('aside', { class: 'cx-memo', 'aria-label': 'Today Memo' },
    h('h3', {}, 'Today Memo'),
    h('div', { class: 'field' }, h('label', { for: dateInput.id }, '상담일'), dateInput),
    FIELDS.map((f) => h('div', { class: 'field' }, h('label', { for: boxes[f].id }, MEMO_LABELS[f]), boxes[f])),
    status);

  return {
    el, flush,
    /** After the screen was built again from the server's list: remember what the server holds (the boxes keep what is typed). */
    setCurrent(list) { known = new Map(list.map((c) => [c.consultDate, c.memo])); if (!dirty() && inFlight === null) { const m = known.get(date); if (m) { for (const f of FIELDS) fields[f] = m[f]; savedKey = keyOf(date, m); syncBoxes(); } } },
    get date() { return date; }, get fields() { return { ...fields }; }, get dirty() { return dirty(); },
    destroy() { destroyed = true; clearTimers(); if (retry !== null) timers.clear(retry); },
  };
}
