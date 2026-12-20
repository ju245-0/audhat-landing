// The small persistent key guide shown while an activity runs: the keys THIS activity uses, as the same key images the guide screen shows.
// The keys come from what the activity itself passes to ui.showGuide({ keys }) (its GUIDE_KEYS), so nothing is listed here by hand.
// It is NOT the pressed-key display (that stays demo-mode only; normal mode has the gray dot). Auditory-first: static, no animation, no sound,
// position: fixed (it takes no room in the page, so it cannot shift anything while a stimulus plays) and it ignores the pointer.
import { h } from './dom.js';
import { keyChip } from './keyImages.js';

/** @returns {{ element: HTMLElement, show(keys: string[]): void, hide(): void, get keys(): string[] }} */
export function createKeyGuide(parent) {
  const element = h('div', { class: 'key-guide', role: 'note', 'aria-label': '이 활동에서 쓰는 키', hidden: true });
  parent.append(element);
  let keys = [];
  return {
    element,
    get keys() { return [...keys]; },
    show(next) {
      keys = (next ?? []).filter(Boolean);
      element.replaceChildren(...keys.map((k) => keyChip(k, { size: 28 })));
      element.hidden = keys.length === 0;
    },
    hide() { keys = []; element.replaceChildren(); element.hidden = true; },
  };
}
