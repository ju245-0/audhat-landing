// On-screen keys for touch screens (a phone or tablet has no number pad, Space or Enter). Each button sends the SAME keyboard events the physical key
// would (event.code), so the activities, the judging and the raw data do not change at all: they cannot tell a touch from a key.
// Shown only on a touch screen (CSS: pointer: coarse), only while an activity shows its key guide, and only for keys that are answers
// (a guide with only Enter is a text-answer screen that has its own 확인 button, so no pad there).
import { h } from './dom.js';
import { keyImage, nameOfKey } from './keyImages.js';

/** key image id -> the physical key (event.code). Voice reaction: O is pad key 5, X is pad key 2 (src/activities/framework/keypad.js). */
export const CODE_OF = Object.freeze({ bu: 'Digit4', bd: 'Digit1', t: 'Digit5', s: 'Digit2', wu: 'Digit6', wd: 'Digit3', o: 'Digit5', x: 'Digit2', space: 'Space', enter: 'Enter' });

/** Which of the guide's keys get a button: none when the only key is Enter. */
export const padKeysOf = (keys = []) => (keys.length === 1 && keys[0] === 'enter' ? [] : keys.filter((k) => CODE_OF[k]));

/** @returns {{ element: HTMLElement, show(keys: string[]): void, hide(): void }} */
export function createTouchPad(parent, { target = globalThis.window } = {}) {
  const element = h('div', { class: 'touch-pad', role: 'group', 'aria-label': '화면 입력 버튼', hidden: true });
  parent.append(element);
  const send = (type, code) => target.dispatchEvent(new globalThis.KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
  const button = (id, glow) => {
    const code = CODE_OF[id];
    const b = h('button', { type: 'button', class: `touch-key touch-key-${id}`, 'aria-label': nameOfKey(id), tabindex: '-1' }, keyImage(id, { size: 44 }));
    // press = pointerdown (not click): the time of the touch is the time of the response; release = pointerup/cancel (a press and a release are two events, as on a keyboard)
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); send('keydown', code);
      if (glow) { b.classList.add('touch-key-lit'); globalThis.setTimeout(() => b.classList.remove('touch-key-lit'), 200); } // visual only: a short gray glow around the border
    });
    const up = () => send('keyup', code);
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  return {
    element,
    show(keys, { glow = true } = {}) { const list = padKeysOf(keys); element.replaceChildren(...list.map((id) => button(id, glow))); element.hidden = list.length === 0; parent.classList?.toggle('has-touch-pad', list.length > 0); },
    hide() { element.replaceChildren(); element.hidden = true; parent.classList?.remove('has-touch-pad'); },
  };
}
