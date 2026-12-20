// Part 2 (3B): the same key twice in a row. Two distinct presses (a release between) are two responses; OS auto-repeat of a held key counts once.
// Reaction times still come straight from event.timeStamp.
import { describe, expect, it } from 'vitest';
import { createCodeCapture, createKeyCapture } from '../../src/activities/framework/index.js';
import { tagInstructions } from '../../src/activities/cheongbaekFlags/tagging.js';
import { fakeTarget, keyEvent } from './fakes.js';

const up = (code) => ({ type: 'keyup', code });
const run = (events, make = (target, onKey) => createKeyCapture({ target, onKey })) => {
  const target = fakeTarget(); const got = [];
  const cap = make(target, (k) => got.push(k));
  for (const e of events) target.dispatch(e);
  cap.stop();
  return { got, target };
};

describe('pad keys: how many responses a sequence of key events gives', () => {
  it('press, release, press of the SAME key = two responses, each with its own event.timeStamp', () => {
    const { got } = run([keyEvent('Digit5', { timeStamp: 1000.25 }), up('Digit5'), keyEvent('Digit5', { timeStamp: 1180.5 }), up('Digit5')]);
    expect(got.map((k) => [k.key, k.timeStamp])).toEqual([['t', 1000.25], ['t', 1180.5]]);
  });
  it('a held key with OS auto-repeat counts once, however many repeat events arrive', () => {
    const { got } = run([keyEvent('Digit5', { timeStamp: 1000 }), keyEvent('Digit5', { repeat: true, timeStamp: 1500 }), keyEvent('Digit5', { repeat: true, timeStamp: 1533 }), keyEvent('Digit5', { repeat: true, timeStamp: 1566 }), up('Digit5')]);
    expect(got).toHaveLength(1);
  });
  it('a keydown flagged repeat AFTER a keyup was seen is still a new press (a keyboard or browser that mislabels a quick second tap)', () => {
    const { got } = run([keyEvent('Numpad2', { timeStamp: 10 }), up('Numpad2'), keyEvent('Numpad2', { repeat: true, timeStamp: 130 }), up('Numpad2'), keyEvent('Numpad2', { repeat: true, timeStamp: 260 })]);
    expect(got.map((k) => k.timeStamp)).toEqual([10, 130, 260]);
  });
  it('a lost keyup (focus change): the next keydown without the repeat flag is a new press, the flagged ones are still repeats', () => {
    const { got } = run([keyEvent('Digit4', { timeStamp: 1 }), keyEvent('Digit4', { timeStamp: 400 }), keyEvent('Digit4', { repeat: true, timeStamp: 433 })]);
    expect(got.map((k) => k.timeStamp)).toEqual([1, 400]);
  });
  it('a repeat that arrives with no earlier keydown (the key was already held when the page got focus) is ignored; after a blur too', () => {
    expect(run([keyEvent('Digit5', { repeat: true, timeStamp: 5 })]).got).toHaveLength(0);
    const { got } = run([keyEvent('Digit5', { timeStamp: 1 }), { type: 'blur' }, keyEvent('Digit5', { repeat: true, timeStamp: 50 })]);
    expect(got).toHaveLength(1);
  });
  it('different keys, and the keypad twin of a digit, are independent presses; non-pad keys are never captured', () => {
    const { got } = run([keyEvent('Digit5', { timeStamp: 1 }), keyEvent('Digit2', { timeStamp: 2 }), keyEvent('Numpad5', { timeStamp: 3 }), keyEvent('KeyA', { timeStamp: 4 })]);
    expect(got.map((k) => k.key)).toEqual(['t', 's', 't']);
  });
  it('Space / Enter (code capture) follow the same rule', () => {
    const { got } = run([keyEvent('Space', { timeStamp: 1 }), up('Space'), keyEvent('Space', { timeStamp: 90 }), keyEvent('Space', { repeat: true, timeStamp: 120 })], (target, onKey) => createCodeCapture({ target, codes: { Space: 'space' }, onKey }));
    expect(got.map((k) => k.timeStamp)).toEqual([1, 90]);
  });
  it('stop() removes every listener it added (keydown, keyup, blur)', () => {
    const { target } = run([]);
    expect([target.count('keydown'), target.count('keyup'), target.count('blur')]).toEqual([0, 0, 0]);
  });
});

describe('the scoring side keeps two same-key presses as two answers', () => {
  it('cheongbaek: an instruction that needs "bu bu" is COR with two presses; one press is SHT', () => {
    const item = { itemId: 'i1', kind: 'single', expected: ['bu', 'bu'], forbidden: [], decisionMs: null, onsetMs: 0 };
    const settings = { chatterMs: 30, intervalMs: 3000 };
    const two = tagInstructions([item], [{ key: 'bu', timeStamp: 700 }, { key: 'bu', timeStamp: 1000 }], settings, { trialId: 't' });
    expect(two[0].tags).toEqual(['COR']); expect(two[0].attrs.pressed).toEqual(['bu', 'bu']);
    expect(tagInstructions([item], [{ key: 'bu', timeStamp: 700 }], settings, { trialId: 't' })[0].tags).toEqual(['SHT']);
  });
  it('only a press within the chatter window (30 ms) of the previous one is dropped; a human double tap (>= 60 ms) never is', () => {
    const item = { itemId: 'i1', kind: 'single', expected: ['bu', 'bu'], forbidden: [], decisionMs: null, onsetMs: 0 };
    const tag = (gap) => tagInstructions([item], [{ key: 'bu', timeStamp: 700 }, { key: 'bu', timeStamp: 700 + gap }], { chatterMs: 30, intervalMs: 3000 }, {})[0].attrs.pressed.length;
    expect([tag(20), tag(60), tag(120)]).toEqual([1, 2, 2]);
  });
});

describe('reaction time comes from event.timeStamp exactly as before', () => {
  it('the captured press carries the event.timeStamp untouched, so rt = timeStamp - decision point is identical to the old arithmetic', () => {
    const onset = 5000.125; const stamps = [5612.375, 5890.625];
    const { got } = run([keyEvent('Digit5', { timeStamp: stamps[0] }), up('Digit5'), keyEvent('Digit5', { timeStamp: stamps[1] })]);
    expect(got.map((k) => k.timeStamp - onset)).toEqual(stamps.map((s) => s - onset));
    const units = tagInstructions([{ itemId: 'i', kind: 'single', expected: ['bu'], forbidden: [], decisionMs: [100], onsetMs: onset }], [{ key: 'bu', timeStamp: stamps[0] }], { chatterMs: 30, intervalMs: 3000 }, {});
    expect(units[0].measures.rt_ms).toBe(stamps[0] - (onset + 100));
  });
});
