// Key-press feedback shared by ALL activities: ONE small gray dot (legacy ui/flow/input_dot.py + activity_host._on_any_key).
// Legacy rules, copied:
//   - every key press during the activity shows the dot, whether the key is an answer key or not and whether it was right or wrong
//     (any key; NOT Enter, which means "next", and not the modifier keys Shift / Ctrl / Alt / Meta / CapsLock / NumLock)
//   - auto-repeat and a key that is still held down do not count again (legacy KeyPressGate); the gate is cleared when the window loses focus
//   - the dot stays 200 ms; a new key while it is visible starts the 200 ms again
//   - same gray dot for everything: it only says "a key came in"
// The dot is purely visual: it listens passively, never calls preventDefault, and never touches scoring, timing or the record.
// Differences from legacy: legacy also flashed on mouse clicks of buttons inside the activity widget; the web activities have no such buttons
// (their buttons are screen navigation), so clicks do not flash.
import dotConfig from '../../config/inputDot.json';

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock']);
const ENTER_CODES = new Set(['Enter', 'NumpadEnter']);

/**
 * @param {object} o
 * @param {EventTarget} o.target       where key events arrive (the window)
 * @param {HTMLElement} o.parent       the dot element is appended here
 * @param {() => boolean} o.isActive   true while an activity is running (not in the guide, a block-end screen, a rating, a paused panel)
 * @param {() => boolean} [o.suppress]  true = do not show the dot now (phones; recall_answer / listening_in_noise / dictation)
 * @param {{set:Function, clear:Function}} [o.timers]
 * @param {object} [o.config]
 */
export function createInputDot({ target, parent, isActive, suppress = () => false, timers, config = dotConfig }) {
  const clock = timers ?? { set: (fn, ms) => globalThis.setTimeout(fn, ms), clear: (id) => globalThis.clearTimeout(id) };
  const doc = parent.ownerDocument;
  const el = doc.createElement('div');
  el.className = 'input-dot';
  el.hidden = true;
  el.setAttribute('aria-hidden', 'true');
  el.style.width = `${config.diameterPx}px`;
  el.style.height = `${config.diameterPx}px`;
  el.style.background = config.color;
  el.style.setProperty('--dot-bottom', `${config.bottomPx}px`);
  parent.append(el);

  const down = new Set(); // legacy KeyPressGate: codes that are held down
  let timer = null;
  let flashes = 0;

  function flash() {
    flashes += 1;
    el.hidden = false;
    if (timer !== null) clock.clear(timer);
    timer = clock.set(() => { el.hidden = true; timer = null; }, config.durationMs);
  }

  const onKeyDown = (event) => {
    if (MODIFIERS.has(event.key)) return;
    if (event.repeat) return;
    if (down.has(event.code)) return;
    down.add(event.code);
    if (ENTER_CODES.has(event.code) || event.key === 'Enter') return;
    if (isActive() && !suppress()) flash(); // suppress: touch-key mode and the typed-answer activities never show the dot
  };
  const onKeyUp = (event) => { down.delete(event.code); };
  const onBlur = () => { down.clear(); };
  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', onBlur);

  return {
    element: el,
    get flashes() { return flashes; },
    hide() { if (timer !== null) { clock.clear(timer); timer = null; } el.hidden = true; },
    stop() {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
      this.hide();
      el.remove();
    },
  };
}
