// Cheongbaek flags (청기백기, id cheongbaek_flags) wired to the shared framework.
// Flow: guide -> practice (answers shown afterwards, never scored) -> blocks of instructions spoken at a fixed interval.
// Keys: the four flag keys of the pad (blue up / down, white up / down). The participant's voice is never recorded.
//
// Raw data saved: {type:'block', trialId, practice, intervalMs, items:[{itemId, kind, text, expected, forbidden, parts, clipId, decisionMs, decisionSource}]},
// {type:'press', trialId, key, timeStamp}; presented: one entry per instruction (role 'instruction', index); units from tagging.js.
import { abortableWait, speechBoundsMs } from '../framework/index.js';
import { playScript } from '../framework/scriptPlayer.js';
import { addPressesRaw, guarded, onsetsOf, presentedOf, pressesOf } from '../common.js';
import { tagKind } from '../../scoring_v3/tags.js';
import { clipIdOf, generate, practiceProblems } from './items.js';
import { tagInstructions } from './tagging.js';

export const ACTIVITY_ID = 'cheongbaek_flags';
export const GUIDE_TEXT = '지시를 듣고 해당하는 깃발 버튼을 바로 누르세요. 청기는 파랑, 백기는 흰색 버튼이에요. 올리라고 하면 위 버튼을, 내리라고 하면 아래 버튼을 누르세요. 올리지 말라거나 내리지 말라고 하면 누르지 마세요. 두 가지를 말하면 말한 순서대로 누르세요.';
export const GUIDE_KEYS = ['bu', 'bd', 'wu', 'wd']; // shown as key images under the guide text
const FLAG_KEYS = new Set(GUIDE_KEYS);
/** A unit is right when it carries a correct tag and no error tag. */
const unitRight = (u) => u.tags.some((t) => tagKind(t) === 'correct') && !u.tags.some((t) => tagKind(t) === 'error');

/**
 * @param {object} options
 * @param {object} options.material  { has(clipId), durationMs(clipId), sha256(clipId), settings }  (see registry)
 * @param {{blocks:number, itemsPerBlock:number}} options.volume
 * @param {object} options.settings  legacy settings (src/stimuli/legacy/cheongbaek_flags.settings.json)
 */
export function createCheongbaekActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
}) {
  const intervalMs = settings.level.intervalS * 1000;
  let practice = [];
  let blockItems = [];
  const buffers = new Map();
  const decisions = new Map(); // itemId -> {decisionMs[], source}

  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };

  /** Decision point of every part: speech part of the clip split by syllables (the legacy estimate; PROVISIONAL). */
  function estimateDecision(item, buffer, durationMs) {
    let lead = 0; let tail = 0;
    if (buffer?.getChannelData) {
      const { startMs, endMs } = speechBoundsMs(buffer.getChannelData(0), buffer.sampleRate, settings.speechThresholdDb);
      lead = startMs; tail = Math.max(0, durationMs - endMs);
    }
    const speech = Math.max(durationMs - lead - tail, 1);
    const per = speech / item.nSyllables;
    return { decisionMs: item.parts.map((p) => lead + per * p.decisionSyllable), source: 'estimate' };
  }

  async function prepare(items) {
    for (const item of items) {
      const clipId = clipIdOf(item);
      if (decisions.has(item.itemId)) continue;
      const hasClip = material.has(clipId);
      const buffer = hasClip ? await loadBuffer(clipId) : null;
      // the DECODED length is used (the manifest has no duration for these clips)
      const d = estimateDecision(item, buffer, buffer ? buffer.duration * 1000 : 3000);
      decisions.set(item.itemId, d);
    }
  }

  const describe = (item) => {
    const clipId = clipIdOf(item);
    const d = decisions.get(item.itemId);
    return {
      itemId: item.itemId, kind: item.kind, text: item.text, expected: item.expected, forbidden: item.forbidden, parts: item.parts,
      clipId: material.has(clipId) ? clipId : null, decisionMs: d.decisionMs, decisionSource: d.source,
    };
  };

  return {
    id: ACTIVITY_ID,
    blocks: () => blockItems,

    async load(ctx) {
      practice = settings.practiceTrials > 0 ? practiceProblems() : []; // two fixed practice problems (see items.js)
      blockItems = Array.from({ length: volume.blocks }, (_, b) => generate(volume.itemsPerBlock, settings.level.negationRatio, settings.level.compoundRatio, seed + b));
      ctx.recorder.set('sessionSeed', seed);
      await prepare([...practice.flat(), ...blockItems.flat()]);
    },

    async intro(ctx) {
      await guarded(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal);
    },

    async practice(ctx) {
      if (practice.length === 0) return;
      for (let i = 0; i < practice.length; i += 1) {
        const id = `practice${i + 1}`;
        const result = await ctx.runProblem(id, (run) => playBlock(ctx, id, practice[i], true, run));
        if (settings.practiceShowCorrectAnswer && !result?.skipped) {
          // after EACH practice problem: what was said, what was pressed, what was right (key images + a right / wrong mark)
          await guarded(ui.showPracticeFeedback?.({ title: `연습 ${i + 1} / ${practice.length}`, items: result.perItem }), ctx.signal);
        }
      }
      await guarded(ui.showPracticeDone?.(), ctx.signal);
    },

    blockCount: () => volume.blocks,

    async runBlock(ctx, b) {
      await ctx.runProblem(`b${b + 1}`, (run) => playBlock(ctx, `b${b + 1}`, blockItems[b], false, run));
    },

    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playBlock(ctx, trialId, items, isPractice, { signal, attempt }) {
    const described = items.map(describe);
    // Step 12 (user feedback: the answer time was too short): an instruction's window is at least intervalS, and ALWAYS at least the length of its sentence
    // PLUS responseAfterEndS (the time to answer after the sentence has ended). The next instruction starts when that window ends, so windows never overlap.
    const afterMs = (settings.level.responseAfterEndS ?? 0) * 1000;
    const windowLensMs = described.map((d) => Math.max(intervalMs, (d.clipId ? (buffers.get(d.clipId)?.duration ?? 0) * 1000 : 0) + afterMs));
    const startsMs = windowLensMs.map((_, i) => settings.leadInMs + windowLensMs.slice(0, i).reduce((a, b) => a + b, 0));
    const events = described.map((d, i) => ({ id: `i${i}`, role: 'instruction', index: i, clipId: d.clipId, atMs: startsMs[i], placeholder: { frequency: 523 } }));
    ui.showStatus?.('playing', { text: '지시를 듣고 키를 누르세요.' });
    const run = await playScript({
      audio: ctx.audio, clock: ctx.clock, loadBuffer, events, endMs: settings.leadInMs + windowLensMs.reduce((a, b) => a + b, 0), keyTarget, wait, signal,
    });
    const presented = presentedOf(trialId, run.events, (id) => material.sha256(id));
    const onsetItems = described.map((d, i) => ({ ...d, onsetMs: run.events[i].onsetMs }));
    const units = tagInstructions(onsetItems, run.presses, { chatterMs: settings.chatterMs, intervalMs, windowLensMs }, { trialId, practice: isPractice });
    ctx.recorder.addRaw({ type: 'block', trialId, practice: isPractice, intervalMs, windowLensMs, leadInMs: settings.leadInMs, items: described });
    addPressesRaw(ctx, trialId, run.presses);
    presented.forEach((p) => ctx.recorder.addPresented(p));
    units.forEach((u) => ctx.recorder.addUnit(u));
    items.forEach(() => ctx.completeTrial());
    if (onJudgment && !isPractice) await guarded(onJudgment({ trialId, attempt, units, presses: run.presses, onsets: run.events.map((e) => e.onsetMs), windows: { intervalMs, windowLensMs, chatterMs: settings.chatterMs } }), signal);
    // what each instruction got: the flag keys pressed between its start and the next instruction's start (feedback screen only)
    const perItem = described.map((d, i) => {
      const from = run.events[i].onsetMs;
      const to = i + 1 < described.length ? run.events[i + 1].onsetMs : from + windowLensMs[i];
      return {
        label: d.text, expectedNone: '누르지 않기', expected: d.expected,
        pressed: run.presses.filter((p) => FLAG_KEYS.has(p.key) && p.timeStamp >= from && p.timeStamp < to).map((p) => p.key),
        correct: unitRight(units[i]),
      };
    });
    return { units, perItem };
  }
}

/** Re-make the units from a SAVED record (raw + presented + settings): must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented } = record.data;
  return raw.filter((r) => r.type === 'block').flatMap((block) => {
    const onsets = onsetsOf(presented, block.trialId, 'instruction');
    const items = block.items.map((it, i) => ({ ...it, onsetMs: onsets[i] }));
    return tagInstructions(items, pressesOf(raw, block.trialId), { chatterMs: record.data.settings.chatterMs, intervalMs: block.intervalMs, windowLensMs: block.windowLensMs }, { trialId: block.trialId, practice: block.practice }); // (older records have no windowLensMs: every window = intervalMs)
  });
}
