// @vitest-environment jsdom
// Part 4 (3B): the persistent key guide: the keys of the running activity, taken from the activity's own GUIDE_KEYS; static; not the pressed-key display.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createKeyGuide } from '../../src/ui/keyGuide.js';
import { GUIDE_KEYS as cheongbaek } from '../../src/activities/cheongbaekFlags/activity.js';
import { GUIDE_KEYS as instruction } from '../../src/activities/instructionKey/activity.js';
import { GUIDE_KEYS as shape } from '../../src/activities/shapeDirectionSwitch/activity.js';
import { GUIDE_KEYS as voice } from '../../src/activities/voiceReaction/activity.js';
import { GUIDE_KEYS as dictation } from '../../src/activities/dictation/activity.js';
import { KEY_IDS } from '../../src/ui/keyImages.js';

describe('key guide', () => {
  it('shows one image + caption per key of the activity, in the activity\'s own order, and hides when cleared', () => {
    const host = document.createElement('div'); const guide = createKeyGuide(host);
    expect(guide.element.hidden).toBe(true);
    guide.show(cheongbaek);
    expect([...guide.element.querySelectorAll('svg')].map((s) => s.dataset.key)).toEqual(cheongbaek);
    expect(guide.element.querySelectorAll('.key-caption')).toHaveLength(cheongbaek.length);
    expect(guide.element.hidden).toBe(false);
    guide.show(voice); expect([...guide.element.querySelectorAll('svg')].map((s) => s.dataset.key)).toEqual(['o', 'x']);
    guide.hide(); expect(guide.element.hidden).toBe(true); expect(guide.element.childElementCount).toBe(0);
    guide.show([]); expect(guide.element.hidden).toBe(true);
  });
  it('every activity\'s key list is made of known key images (so the guide can draw all of them)', () => {
    for (const keys of [cheongbaek, instruction, shape, voice, dictation]) for (const k of keys) expect(KEY_IDS).toContain(k);
  });
  it('is a labelled note: not interactive, no animation, taken out of the layout flow (fixed), and not the pressed-key display', () => {
    const host = document.createElement('div'); const guide = createKeyGuide(host);
    expect(guide.element.getAttribute('role')).toBe('note'); expect(guide.element.getAttribute('aria-label')).toMatch(/키/);
    expect(guide.element.querySelector('button, a, input')).toBeNull();
    const css = readFileSync('src/style.css', 'utf8');
    const rule = css.slice(css.indexOf('.key-guide {')); const block = rule.slice(0, rule.indexOf('}'));
    expect(block).toMatch(/position:\s*fixed/); expect(block).toMatch(/pointer-events:\s*none/);
    expect(block).not.toMatch(/animation|transition|blink|flash/);
    expect(css).toMatch(/@media \(max-width: 480px\) \{ \.key-guide/);
  });
});
