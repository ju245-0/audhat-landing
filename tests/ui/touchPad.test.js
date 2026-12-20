// @vitest-environment jsdom
// Touch buttons: the same key events as the physical keys (so every activity reads them unchanged), only for answer keys, hidden otherwise.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CODE_OF, createTouchPad, padKeysOf } from '../../src/ui/touchPad.js';
import { padKeyOf, createKeyCapture, createCodeCapture } from '../../src/activities/framework/keypad.js';
import { GUIDE_KEYS as cheongbaek } from '../../src/activities/cheongbaekFlags/activity.js';
import { GUIDE_KEYS as instruction } from '../../src/activities/instructionKey/activity.js';
import { GUIDE_KEYS as voice } from '../../src/activities/voiceReaction/activity.js';

const press = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
describe('touch pad', () => {
  it('maps the four flag keys to the same pad keys the keyboard uses (the activity cannot tell the difference)', () => {
    for (const [id, pad] of [['bu', 'bu'], ['bd', 'bd'], ['wu', 'wu'], ['wd', 'wd'], ['t', 't'], ['s', 's'], ['o', 't'], ['x', 's']]) expect(padKeyOf({ code: CODE_OF[id] })).toBe(pad);
  });
  it('a touch sends keydown on press and keyup on release to the key target; the activity capture hears it as a key press', () => {
    const host = document.createElement('div'); const target = new EventTarget(); const got = [];
    const cap = createKeyCapture({ target, onKey: (k) => got.push(k.key) });
    const pad = createTouchPad(host, { target }); pad.show(cheongbaek);
    const buttons = [...pad.element.querySelectorAll('button')];
    expect(buttons.map((b) => b.className.match(/touch-key-(\w+)/)[1])).toEqual(cheongbaek);
    press(buttons[0], 'pointerdown'); press(buttons[0], 'pointerup'); press(buttons[0], 'pointerdown'); press(buttons[2], 'pointerdown');
    expect(got).toEqual(['bu', 'bu', 'wu']); // two separate presses of the same key count twice (a release in between)
    cap.stop();
  });
  it('Space and Enter work for the instruction key activity', () => {
    const target = new EventTarget(); const got = [];
    const cap = createCodeCapture({ target, codes: { Space: 'space', Enter: 'enter' }, onKey: (k) => got.push(k.key) });
    const pad = createTouchPad(document.createElement('div'), { target }); pad.show(instruction);
    for (const b of pad.element.querySelectorAll('button')) if (/space|enter/.test(b.className)) { press(b, 'pointerdown'); press(b, 'pointerup'); }
    expect(got).toEqual(['space', 'enter']); cap.stop();
  });
  it('no buttons for a text-answer screen (only Enter) or when nothing runs; hide() clears it', () => {
    expect(padKeysOf(['enter'])).toEqual([]); expect(padKeysOf(voice)).toEqual(['o', 'x']);
    const pad = createTouchPad(document.createElement('div'), { target: new EventTarget() });
    expect(pad.element.hidden).toBe(true); pad.show(['enter']); expect(pad.element.hidden).toBe(true);
    pad.show(voice); expect(pad.element.hidden).toBe(false); pad.hide(); expect(pad.element.hidden).toBe(true); expect(pad.element.childElementCount).toBe(0);
  });
  it('buttons are big (72px) and shown only on a touch screen', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.touch-pad \{ display: none; \}/); expect(css).toMatch(/@media \(pointer: coarse\)/); expect(css).toMatch(/\.touch-key \{[^}]*min-height: 72px/);
  });
});
