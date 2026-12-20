// @vitest-environment jsdom
// Check-mode judgment panel (step 11): shows the tags re-derived with the active thresholds and marks units that differ from the tags at recording.
import { describe, expect, it } from 'vitest';
import { createRunScreen } from '../../src/ui/runScreen.js';

const screen = () => {
  const root = document.createElement('div'); document.body.replaceChildren(root);
  return createRunScreen(root, { controls: { available: () => ({ checkNotes: false }), last: {} }, title: 't' });
};
const units = [{ id: 'a', tags: ['HIT'], measures: { rt_ms: 500 }, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }];

describe('judgment panel with re-derived tags', () => {
  it('a unit whose re-derived tags differ is marked with the tags at recording; the summary line says how many differ', async () => {
    const s = screen();
    const p = s.showJudgment({ trialId: 't1', units, presses: [], onsets: [0], windows: {}, retag: { canRetag: true, byId: { a: { tags: ['LAT'], tagsAtRecording: ['HIT'], changed: true }, b: { tags: ['OMI'], tagsAtRecording: ['OMI'], changed: false } } } });
    expect(document.querySelector('.retag-line').textContent).toContain('다른 단위가 1개');
    expect(document.querySelector('.retag-line').className).toContain('judgment-retag');
    const rows = [...document.querySelectorAll('table.judgment tbody tr')].map((r) => r.children[1].textContent);
    expect(rows).toEqual(['LAT (기록 당시: HIT)', 'OMI']);
    expect(document.querySelector('.judgment-summary').textContent).toContain('LAT=늦음'); // the one-line summary uses the re-derived tags
    document.querySelector('.judgment-next').click(); await p;
  });
  it('same tags: "같아요"; a record that cannot be re-tagged says so; without retag info nothing is added', async () => {
    let s = screen();
    let p = s.showJudgment({ trialId: 't', units, presses: [], onsets: [0], windows: {}, retag: { canRetag: true, byId: {} } });
    expect(document.querySelector('.retag-line').textContent).toContain('같아요');
    document.querySelector('.judgment-next').click(); await p;
    s = screen();
    p = s.showJudgment({ trialId: 't', units, presses: [], onsets: [0], windows: {}, retag: { canRetag: false, byId: {} } });
    expect(document.querySelector('.retag-line').textContent).toContain('기록 당시 태그 그대로');
    document.querySelector('.judgment-next').click(); await p;
    s = screen();
    p = s.showJudgment({ trialId: 't', units, presses: [], onsets: [0], windows: {} });
    expect(document.querySelector('.retag-line')).toBeNull();
    document.querySelector('.judgment-next').click(); await p;
  });
});
