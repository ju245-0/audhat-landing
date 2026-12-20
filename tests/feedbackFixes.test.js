// @vitest-environment jsdom
// Step 5 part 10: guide texts without key numbers, key images, practice result screens, participation highlight, no "잠시 쉬어요",
// paces (cheongbaek / shape), song windows, the fixed practice problems.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GUIDE_TEXT as cbGuide, createCheongbaekActivity } from '../src/activities/cheongbaekFlags/activity.js';
import { GUIDE_TEXT as ikGuide, createInstructionKeyActivity } from '../src/activities/instructionKey/activity.js';
import { GUIDE_TEXT as sdGuide, createShapeSwitchActivity } from '../src/activities/shapeDirectionSwitch/activity.js';
import { GUIDE_TEXT as vrGuide } from '../src/activities/voiceReaction/activity.js';
import { GUIDE_TEXT as swGuide, createSongWordActivity } from '../src/activities/songWord/activity.js';
import { ACTIVITY_MODULES } from '../src/activities/registry.js';
import { practiceProblems, practiceItems } from '../src/activities/cheongbaekFlags/items.js';
import { fixedPracticeTrials } from '../src/activities/shapeDirectionSwitch/trials.js';
import { windowsOf } from '../src/activities/songWord/tagging.js';
import { createRunScreen } from '../src/ui/runScreen.js';
import { participationNodes } from '../src/flow/flowScreens.js';
import { KEY_IDS, KEY_NAMES, keyImage, keyRow } from '../src/ui/keyImages.js';
import cbLegacy from '../src/stimuli/legacy/cheongbaek_flags.settings.json';
import shapeLegacy from '../src/stimuli/legacy/shape_direction_switch.settings.json';
import songLegacy from '../src/stimuli/legacy/song_word.settings.json';
import { manifestOf, perfOf, runWith } from './activities/harness.js';
import instructionLegacy from '../src/stimuli/legacy/instruction_key.settings.json';
import { judgementWindows } from '../src/activities/instructionKey/judgement.js';

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe('A1: no key numbers in any text; the buttons are named', () => {
  it('no "N번 키" expression anywhere in the app sources (screens, guides, flow texts)', () => {
    const files = [...walk('src/activities'), ...walk('src/ui'), ...walk('src/flow'), 'src/config/flowTexts.json', 'src/activities.js'].filter((f) => /\.(js|json)$/.test(f));
    for (const f of files) expect(readFileSync(f, 'utf-8'), f).not.toMatch(/\d\s*번\s*(키|버튼)|패드의 \d번/);
  });
  it('each guide names its buttons: 세모 / 네모, 파랑 / 흰색 위 / 아래, O / X, 스페이스, 엔터', () => {
    expect(ikGuide).toMatch(/세모 버튼/); expect(ikGuide).toMatch(/네모 버튼/); expect(ikGuide).toMatch(/스페이스/); expect(ikGuide).toMatch(/엔터/);
    expect(cbGuide).toMatch(/파랑/); expect(cbGuide).toMatch(/흰색/); expect(cbGuide).toMatch(/위 버튼/); expect(cbGuide).toMatch(/아래 버튼/);
    expect(sdGuide).toMatch(/위 버튼/); expect(sdGuide).not.toMatch(/하양/); expect(sdGuide).toMatch(/아래 버튼/); expect(sdGuide).toMatch(/세모 버튼/);
    expect(vrGuide).toMatch(/O 버튼/); expect(vrGuide).toMatch(/X 버튼/);
    expect(swGuide).toMatch(/스페이스/);
  });
  it('D1: the shape guide has no quotation marks and no "이라는" (the old text was read as "방향시라는")', () => {
    expect(sdGuide).not.toMatch(/["“”']/);
    expect(sdGuide).not.toMatch(/이라는/);
  });
  it('the guide audio texts are the guide texts of the activities (tools/audio/ttsTexts.json)', () => {
    const items = JSON.parse(readFileSync('tools/audio/ttsTexts.json', 'utf-8')).items;
    const text = (id) => items.find((i) => i.id === id).text;
    expect(text('guide_instruction_key')).toBe(ikGuide);
    expect(text('guide_cheongbaek_flags')).toBe(cbGuide);
    expect(text('guide_shape_direction_switch')).toBe(sdGuide);
    expect(text('guide_voice_reaction')).toBe(vrGuide);
    expect(text('guide_song_word')).toBe(swGuide);
  });
});

describe('A3: key images (one shared component)', () => {
  it('every key id has an SVG image with its name; bad ids are refused', () => {
    expect([...KEY_IDS].sort()).toEqual(['bd', 'bu', 'enter', 'o', 's', 'space', 't', 'wd', 'wu', 'x']);
    for (const id of KEY_IDS) {
      const svg = keyImage(id);
      expect(svg.tagName.toLowerCase()).toBe('svg');
      expect(svg.getAttribute('aria-label')).toBe(KEY_NAMES[id]);
      expect(svg.dataset.key).toBe(id);
    }
    expect(() => keyImage('nope')).toThrow(RangeError);
  });
  it('the pad look: blue key with an arrow up / down, white key with an arrow up / down, a triangle, a square', () => {
    const fill = (id) => keyImage(id).querySelector('rect').getAttribute('fill');
    expect(fill('bu')).toBe('#2f6fed'); expect(fill('bd')).toBe('#2f6fed');
    expect(fill('wu')).toBe('#ffffff'); expect(fill('wd')).toBe('#ffffff');
    expect(keyImage('bd').querySelector('path').getAttribute('transform')).toContain('rotate(180'); // arrow down
    expect(keyImage('bu').querySelector('path').getAttribute('transform')).toBe('');
    expect(keyImage('t').querySelector('polygon')).not.toBeNull();
    expect(keyImage('s').querySelectorAll('rect').length).toBe(2); // key cap + the square
  });
  it('keyRow: images in order, or the "none" text', () => {
    const row = keyRow(['t', 'space', 's']);
    expect([...row.querySelectorAll('svg')].map((s) => s.dataset.key)).toEqual(['t', 'space', 's']);
    expect(keyRow([], { none: '누르지 않음' }).textContent).toBe('누르지 않음');
  });
});

function runScreenIn() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const controls = { available: () => ({}), last: {} };
  return { root, screen: createRunScreen(root, { controls, title: 't' }) };
}

describe('A3: the practice result screen', () => {
  it('shows the problem, the pressed keys and the right keys as images, and a right / wrong mark; "누르지 않음" when nothing was pressed', () => {
    const { root, screen } = runScreenIn();
    const done = screen.showPracticeFeedback({ title: '연습 1 / 2', items: [
      { label: '청기 올려', pressed: ['bu'], expected: ['bu'], correct: true },
      { label: '백기 올리지 마', pressed: [], expected: [], correct: true, expectedNone: '누르지 않기' },
      { label: '청기 내려', pressed: [], expected: ['bd'], correct: false },
    ] });
    const items = [...root.querySelectorAll('.practice-item')];
    expect(items).toHaveLength(3);
    expect(items[0].querySelector('.mark').textContent).toBe('✔ 맞았어요');
    expect([...items[0].querySelectorAll('svg')].map((s) => s.dataset.key)).toEqual(['bu', 'bu']);
    expect(items[1].textContent).toContain('누르지 않음'); expect(items[1].textContent).toContain('누르지 않기');
    expect(items[2].querySelector('.mark').textContent).toBe('✘ 틀렸어요');
    expect(items[2].classList.contains('wrong')).toBe(true);
    expect(root.querySelector('h3').textContent).toBe('연습 1 / 2');
    root.querySelector('.practice-ok').click();
    return done;
  });
  it('the "연습이 끝났습니다" screen waits for 확인', async () => {
    const { root, screen } = runScreenIn();
    let finished = false;
    const p = screen.showPracticeDone().then(() => { finished = true; });
    expect(root.querySelector('.practice-done').textContent).toBe('연습이 끝났습니다. 본 문제를 시작합니다.');
    await Promise.resolve();
    expect(finished).toBe(false);
    root.querySelector('.practice-done-ok').click();
    await p;
    expect(finished).toBe(true);
  });
  it('the guide shows the key images under the text', () => {
    const { root, screen } = runScreenIn();
    screen.showGuide('안내', { keys: ['bu', 'bd', 'wu', 'wd'] });
    expect([...root.querySelectorAll('.guide-keys svg')].map((s) => s.dataset.key)).toEqual(['bu', 'bd', 'wu', 'wd']);
    expect([...root.querySelectorAll('.key-caption')].map((c) => c.textContent)).toEqual(['파랑 위', '파랑 아래', '흰색 위', '흰색 아래']);
  });
});

describe('A4: participation rating', () => {
  it('the chosen option is highlighted (class + aria-pressed), only one at a time, and 다음 stays disabled until one is chosen', () => {
    let result = 'none';
    const holder = document.createElement('div');
    holder.append(...participationNodes('청기백기', (v) => { result = v; }));
    const faces = [...holder.querySelectorAll('.face')];
    const next = holder.querySelector('.participation-next');
    expect(faces).toHaveLength(5);
    expect(next.disabled).toBe(true);
    expect(faces.some((f) => f.classList.contains('selected'))).toBe(false);
    faces[3].click();
    expect(next.disabled).toBe(false);
    expect(faces.map((f) => f.classList.contains('selected'))).toEqual([false, false, false, true, false]);
    expect(faces.map((f) => f.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true', 'false']);
    faces[0].click();
    expect(faces.map((f) => f.classList.contains('selected'))).toEqual([true, false, false, false, false]);
    next.click();
    expect(result).toBe(1);
    expect(readFileSync('src/style.css', 'utf-8')).toContain('.face.selected'); // the selected state is styled
  });
});

describe('E1: no "잠시 쉬어요" between voice-reaction problems', () => {
  it('the between-problems status is empty; the old sentence is nowhere in the sources', () => {
    const { root, screen } = runScreenIn();
    screen.showStatus('between', { seconds: 5 });
    expect(root.querySelector('.status').textContent).toBe('');
    for (const f of [...walk('src/ui'), ...walk('src/activities'), ...walk('src/flow'), 'src/config/flowTexts.json']) expect(readFileSync(f, 'utf-8'), f).not.toContain('잠시 쉬어요');
  });
});

describe('C2 / D4 / F1: new pace and windows come from override files; the legacy files stay as they were', () => {
  it('cheongbaek interval 4.0 -> 2.4 s; shape prep 1.5 -> 0.9 s and gap 3.0 -> 1.8 s; song HIT 800 -> 1600 ms, LAT 700 -> 1400 ms', () => {
    expect(cbLegacy.level.intervalS).toBe(4.0);
    expect(shapeLegacy.level).toMatchObject({ prepS: 1.5, itiS: 3.0 });
    expect(songLegacy.windows).toMatchObject({ hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 });
    expect(ACTIVITY_MODULES.cheongbaek_flags.settings().level.intervalS).toBe(2.4);
    expect(ACTIVITY_MODULES.cheongbaek_flags.settings().level.negationRatio).toBe(0.15); // other values untouched
    expect(ACTIVITY_MODULES.shape_direction_switch.settings().level).toMatchObject({ prepS: 0.9, itiS: 0.3, cueInterval: 'fixed4' }); // step 12: gap 1.8 -> 0.3 s
    expect(ACTIVITY_MODULES.shape_direction_switch.settings().responseWindowMs).toEqual([150, 3500]); // step 12: window end 2000 -> 3500 ms
    expect(ACTIVITY_MODULES.song_word.settings().windows).toEqual({ hitEndMs: 1600, lateToleranceMs: 1400, nextTargetMarginMs: 200 });
  });
  it('the song window never reaches past the next target minus the margin (a target 1 s later caps both ends at 800 ms; 4 s later: 1600 / 3000)', () => {
    const w = ACTIVITY_MODULES.song_word.settings().windows;
    expect(windowsOf([0, 1000, 5000], w)).toEqual([{ hitEnd: 800, lateEnd: 800 }, { hitEnd: 1600, lateEnd: 3000 }, { hitEnd: 1600, lateEnd: 3000 }]);
  });
  it('the estimate uses the new values (item time of cheongbaek = sentence 2.8 s + 1.5 s answer time after it; step 12)', () => {
    expect(ACTIVITY_MODULES.cheongbaek_flags.itemStimulusS()).toBeCloseTo(4.3, 9);
  });
});

describe('C3: two fixed practice problems that cover every case type', () => {
  const problems = practiceProblems();
  it('exactly two problems, each a short run of two instructions', () => {
    expect(problems).toHaveLength(2);
    expect(problems.map((p) => p.map((i) => i.text))).toEqual([['청기 올려', '청기 내리고 백기 올려'], ['청기 올리지 말고 백기 내려', '백기 올리지 마']]);
  });
  it('coverage: all 4 instruction kinds, all 4 keys, both flags negated, a two-key order, a do-not-press instruction', () => {
    const all = problems.flat();
    expect(new Set(all.map((i) => i.kind))).toEqual(new Set(['single', 'compound', 'neg_action', 'pure_neg']));
    expect(new Set(all.flatMap((i) => i.parts.map((p) => p.action)))).toEqual(new Set(['bu', 'bd', 'wu', 'wd']));
    expect(new Set(all.flatMap((i) => i.parts.filter((p) => p.negated).map((p) => p.action[0])))).toEqual(new Set(['b', 'w']));
    expect(all.some((i) => i.expected.length === 2)).toBe(true);
    expect(all.some((i) => i.expected.length === 0)).toBe(true);
    expect(practiceItems(4)).toHaveLength(4); // (the legacy list stays for the parity test)
  });
});

describe('D2: four fixed shape practice problems in the given order', () => {
  it('rule 방향: 세모 위, 네모 아래; then rule 모양: 네모 위, 세모 아래', () => {
    const t = fixedPracticeTrials();
    expect(t.map((x) => [x.rule, x.stimulusWord])).toEqual([['direction', '세모 위'], ['direction', '네모 아래'], ['shape', '네모 위'], ['shape', '세모 아래']]);
    expect(t.map((x) => x.correct)).toEqual(['wu', 'wd', 's', 't']);
    expect(t.every((x) => x.practice && x.cueRule === x.rule)).toBe(true);
  });
});

// ------------------------------------------------------------------ the activities show the result screen after EACH practice problem
const FOLDERS = (names) => Object.fromEntries(names.map((n) => [n, manifestOf(n).clips]));
function feedbackUi(log) {
  return {
    showGuide: async () => {}, showStatus: () => {},
    showPracticeFeedback: async (card) => { log.push(['feedback', card]); },
    showPracticeDone: async () => { log.push(['done']); },
  };
}

describe('practice result screens (activities, fake audio / keys)', () => {
  it('cheongbaek: one screen per practice problem (2 instructions each), then the "연습이 끝났습니다" screen', async () => {
    const log = [];
    await runWith({
      activityId: 'cheongbaek_flags', folders: FOLDERS(['cheongbaek_flags']), loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity,
      settings: ACTIVITY_MODULES.cheongbaek_flags.settings(), volume: { blocks: 1, itemsPerBlock: 2 }, extra: { ui: feedbackUi(log) },
      onPlay: ({ sources, call, press }) => {
        if (call === 0) { // problem 1: both instructions answered right
          press('bu', perfOf(sources[0].when) + 1500);
          press('bd', perfOf(sources[1].when) + 1500); press('wu', perfOf(sources[1].when) + 1800);
        } // problem 2: nothing pressed: the first instruction needs a key (wrong), the pure negation is right
      },
    });
    expect(log.map((l) => l[0])).toEqual(['feedback', 'feedback', 'done']);
    const [c1, c2] = [log[0][1], log[1][1]];
    expect(c1.title).toBe('연습 1 / 2'); expect(c2.title).toBe('연습 2 / 2');
    expect(c1.items.map((i) => [i.label, i.pressed, i.expected, i.correct])).toEqual([['청기 올려', ['bu'], ['bu'], true], ['청기 내리고 백기 올려', ['bd', 'wu'], ['bd', 'wu'], true]]);
    expect(c2.items.map((i) => [i.label, i.pressed, i.expected, i.correct])).toEqual([['청기 올리지 말고 백기 내려', [], ['wd'], false], ['백기 올리지 마', [], [], true]]);
  });

  it('shape: one screen per practice problem (4), the rule and the word as the label, the pressed key and the right key', async () => {
    const log = [];
    await runWith({
      activityId: 'shape_direction_switch', folders: FOLDERS(['shape_direction_switch']), loadMaterial: (p) => p.shapeDirectionSwitch(), create: createShapeSwitchActivity,
      settings: ACTIVITY_MODULES.shape_direction_switch.settings(), volume: { blocks: 1, itemsPerBlock: 2 }, extra: { ui: feedbackUi(log) },
      onPlay: ({ sources, call, press }) => {
        const stim = sources[sources.length - 1];
        if (call === 0) press('wu', perfOf(stim.when) + 900); // right
        if (call === 1) press('wu', perfOf(stim.when) + 900); // wrong (should be wd)
        // calls 2 and 3: no press
      },
    });
    expect(log.map((l) => l[0])).toEqual(['feedback', 'feedback', 'feedback', 'feedback', 'done']);
    const items = log.slice(0, 4).map((l) => l[1].items[0]);
    expect(items.map((i) => i.label)).toEqual(['방향: 세모 위', '방향: 네모 아래', '모양: 네모 위', '모양: 세모 아래']);
    expect(items.map((i) => i.expected)).toEqual([['wu'], ['wd'], ['s'], ['t']]);
    expect(items.map((i) => i.pressed)).toEqual([['wu'], ['wu'], [], []]);
    expect(items.map((i) => i.correct)).toEqual([true, false, false, false]);
  });

  it('instruction key: one screen per practice sentence with the key sequence, then "연습이 끝났습니다"', async () => {
    const log = [];
    const clipOf = (dsl) => manifestOf('cheonggi_baekgi').clips.find((c) => c.meta.dsl === dsl);
    const settings = { ...instructionLegacy, judgementWindows: judgementWindows() };
    let n = 0;
    await runWith({
      activityId: 'instruction_key', folders: FOLDERS(['cheonggi_baekgi']), loadMaterial: (p) => p.instructionKey(), create: createInstructionKeyActivity,
      settings, volume: { blocks: 1, itemsPerBlock: 2 }, minWaitMs: 100, extra: { ui: feedbackUi(log) },
      onPlay: ({ sources, press }) => {
        n += 1;
        if (n > 2) return;
        const onset = perfOf(sources[0].when);
        const clip = clipOf(n === 1 ? 'F1,J2' : '~F1,J2');
        const at = (i) => onset + clip.meta.clauses[i].offset_ms + 300;
        if (n === 1) { press('t', at(0)); press('space', at(0) + 300); press('s', at(1)); press('s', at(1) + 120); press('space', at(1) + 400); press('enter', onset + clip.meta.clauses[1].offset_ms + 900); }
        else { press('space', at(0)); press('s', at(1)); press('space', at(1) + 400); press('enter', onset + clip.meta.clauses[1].offset_ms + 900); } // wrong: only one J
      },
    });
    expect(log.map((l) => l[0])).toEqual(['feedback', 'feedback', 'done']);
    const [a, b] = [log[0][1].items[0], log[1][1].items[0]];
    expect(a.expected).toEqual(['t', 'space', 's', 's']);
    expect(a.pressed).toEqual(['t', 'space', 's', 's', 'space']);
    expect(b.expected).toEqual(['space', 's', 's']);
    expect(b.correct).toBe(false);
    expect(typeof a.label).toBe('string');
  });
});

describe('pace and windows inside the running activities', () => {
  it('cheongbaek: instructions are at least 2.4 s apart, and each window lasts its sentence length + 1.5 s (step 12: the answer time after the sentence); every window ends at the next instruction', async () => {
    const { audioContext, record } = await runWith({
      activityId: 'cheongbaek_flags', folders: FOLDERS(['cheongbaek_flags']), loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity,
      settings: ACTIVITY_MODULES.cheongbaek_flags.settings(), volume: { blocks: 1, itemsPerBlock: 5 },
    });
    const src = audioContext.started.slice(-5);
    // (the fake clips are 1 s long here: window = max(2.4 s, 1 s + 1.5 s) = 2.5 s)
    for (let i = 1; i < 5; i += 1) expect(src[i].when - src[i - 1].when).toBeCloseTo(2.5, 6);
    const block = record.data.raw.find((r) => r.type === 'block' && !r.practice);
    expect(block.intervalMs).toBe(2400);
    expect(block.windowLensMs).toEqual([2500, 2500, 2500, 2500, 2500]);
  });
  it('shape: cue -> stimulus 0.9 s (was 1.5 s); each trial window is at least the response window + the 1.8 s gap (it never overlaps the next trial)', async () => {
    const { audioContext, record } = await runWith({
      activityId: 'shape_direction_switch', folders: FOLDERS(['shape_direction_switch']), loadMaterial: (p) => p.shapeDirectionSwitch(), create: createShapeSwitchActivity,
      settings: ACTIVITY_MODULES.shape_direction_switch.settings(), volume: { blocks: 1, itemsPerBlock: 4 },
    });
    const block = record.data.raw.find((r) => r.type === 'block' && !r.practice);
    for (const len of block.windowLensMs) expect(len).toBeGreaterThanOrEqual(3500 + 300); // step 12: 3500 ms window + 0.3 s gap = the same 3.8 s as before
    // practice problem 1 (cue, then the stimulus): the pause is the cue length + 0.9 s
    const [cue, stim] = audioContext.started.slice(0, 2);
    const cueLen = manifestOf('shape_direction_switch').clips.find((c) => c.id === 'sds_cue_direction');
    expect(stim.when - cue.when).toBeGreaterThan(0.9);
    expect(stim.when - cue.when).toBeLessThan(0.9 + 2.5);
    expect(cueLen).toBeDefined();
  });
  it('song word: a press 1.5 s after the target is a HIT now (it was LAT); the judgment panel gets the new windows', async () => {
    const songClip = { id: 's_one', path: 'song_word/s_one.mp3', sha256: 'a'.repeat(64), bytes: 10, duration_ms: 20000, source: 'data', meta: { title: 't', target_word: '가나', target_onsets_ms: [3000, 9000] } };
    const seen = [];
    const { record } = await runWith({
      activityId: 'song_word', folders: { song_word: [songClip] }, loadMaterial: (p) => p.songWord(), create: createSongWordActivity,
      settings: ACTIVITY_MODULES.song_word.settings(), volume: { blocks: 1, itemsPerBlock: 1 },
      extra: { onJudgment: async (info) => { seen.push(info.windows); } },
      onPlay: ({ sources, press }) => { const o = perfOf(sources[sources.length - 1].when); press('space', o + 3000 + 1500); press('space', o + 9000 + 2500); },
    });
    expect(record.data.units.map((u) => u.tags.join('+'))).toEqual(['HIT', 'LAT']);
    expect(seen[0]).toMatchObject({ hitEndMs: 1600, lateToleranceMs: 1400 });
  });
});

describe('step 12: cheongbaek answer time after the sentence', () => {
  it('a long sentence gets a long window: window = max(interval, sentence length + 1.5 s); a press 1.4 s after a 3 s sentence still counts for that instruction', async () => {
    const clips = FOLDERS(['cheongbaek_flags']).cheongbaek_flags.map((c) => ({ ...c, duration_ms: 3000 }));
    const { record, audioContext } = await runWith({
      activityId: 'cheongbaek_flags', folders: { cheongbaek_flags: clips }, loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity,
      settings: ACTIVITY_MODULES.cheongbaek_flags.settings(), volume: { blocks: 1, itemsPerBlock: 3 },
    });
    const block = record.data.raw.find((r) => r.type === 'block' && !r.practice);
    expect(block.windowLensMs).toEqual([4500, 4500, 4500]);
    const src = audioContext.started.slice(-3);
    expect(src[1].when - src[0].when).toBeCloseTo(4.5, 6);
  });
  it('re-tagging uses the recorded window lengths (older records without windowLensMs keep using intervalMs)', async () => {
    const { rescoreUnits } = await import('../src/activities/cheongbaekFlags/activity.js');
    const { record } = await runWith({
      activityId: 'cheongbaek_flags', folders: FOLDERS(['cheongbaek_flags']), loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity,
      settings: ACTIVITY_MODULES.cheongbaek_flags.settings(), volume: { blocks: 1, itemsPerBlock: 3 },
    });
    expect(rescoreUnits(record)).toEqual(record.data.units);
    const old = JSON.parse(JSON.stringify(record));
    old.data.raw.forEach((r) => { if (r.type === 'block') delete r.windowLensMs; });
    expect(() => rescoreUnits(old)).not.toThrow();
  });
});
