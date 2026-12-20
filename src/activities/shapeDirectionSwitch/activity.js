// Shape / direction switch (모양 방향 바꾸기, id shape_direction_switch) wired to the shared framework.
// Per trial: [cue voice "모양" / "방향"] -> prep time -> stimulus voice ("세모 위" ...) -> response window -> trial gap.
// Keys: shape rule: triangle = pad 5 ("t"), square = pad 2 ("s"); direction rule: up = pad 6 ("wu"), down = pad 3 ("wd").
//
// Raw saved: {type:'block', trialId, practice, windowLensMs, trials:[...]}, {type:'press', ...}; presented: role 'cue' / 'stimulus' per trial index.
// A stimulus clip that is missing (square-up has no usable file) is replaced by a WebAudio beep and its trial is marked invalid.
import { abortableWait, speechBoundsMs } from '../framework/index.js';
import { playScript } from '../framework/scriptPlayer.js';
import { addPressesRaw, guarded, onsetsOf, presentedOf, pressesOf } from '../common.js';
import { DIRECTION_WORD, SHAPE_WORD, fixedPracticeTrials, generate, keyUnderRule } from './trials.js';
import { tagTrials } from './tagging.js';
import { ensureSwitches } from './blockRules.js';

export const ACTIVITY_ID = 'shape_direction_switch';
// No quotation marks around 모양 / 방향 and no "이라는" right after them (the old text was read as "방향시라는" by the TTS).
export const GUIDE_TEXT = '먼저 두 가지 규칙인 모양이나 방향 중 하나를 알려 주는 말이 나와요. 규칙이 모양일 때는 세모 버튼과 네모 버튼을, 방향일 때는 위 버튼과 아래 버튼을 누르세요. 새로운 규칙이 나올 때까지 동일한 규칙을 계속 사용하세요.';
export const GUIDE_KEYS = ['t', 's', 'wu', 'wd'];
export const cueClipId = (rule) => `sds_cue_${rule}`;
export const stimClipId = (shape, direction) => `sds_stim_${shape}_${direction}`;
const RULE_NAMES = { shape: '모양', direction: '방향' };

export function createShapeSwitchActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
}) {
  const winEnd = settings.responseWindowMs[1];
  const prepMs = settings.level.prepS * 1000;
  const itiMs = settings.level.itiS * 1000;
  let practice = [];
  let blocks = [];
  const buffers = new Map();
  const wordOnsets = new Map(); // stimulus clip id -> { shapeMs, directionMs, source }

  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };

  /** Word onsets inside a stimulus clip: speech part split by syllables (2 for the shape word, 1 for the direction word). PROVISIONAL. */
  async function estimateWords(shape, direction) {
    const id = stimClipId(shape, direction);
    if (wordOnsets.has(id)) return wordOnsets.get(id);
    let lead = 0; let end = settings.stimulusDurationMsFallback;
    if (material.has(id)) {
      const buffer = await loadBuffer(id);
      end = buffer.duration * 1000; // the DECODED length (the manifest has no duration for these clips)
      if (buffer?.getChannelData) ({ startMs: lead, endMs: end } = speechBoundsMs(buffer.getChannelData(0), buffer.sampleRate, settings.speechThresholdDb));
    }
    const shapeSyll = SHAPE_WORD[shape].length;
    const total = shapeSyll + DIRECTION_WORD[direction].length;
    const w = { shapeMs: lead, directionMs: lead + ((end - lead) * shapeSyll) / total, source: 'estimate' };
    wordOnsets.set(id, w);
    return w;
  }

  async function describeTrials(trials) {
    const out = [];
    for (const t of trials) {
      const w = await estimateWords(t.shape, t.direction);
      const sid = stimClipId(t.shape, t.direction);
      out.push({
        index: t.index, rule: t.rule, cueRule: t.cueRule, cueType: t.cueType, position: t.position, shape: t.shape, direction: t.direction,
        stimulusWord: t.stimulusWord, correct: t.correct, otherRuleCorrect: keyUnderRule(t, t.rule === 'shape' ? 'direction' : 'shape'),
        practice: t.practice, phase: t.phase, placeholder: !material.has(sid), wordOnsets: { shapeMs: w.shapeMs, directionMs: w.directionMs, source: w.source },
        cueClipId: t.cueRule && material.has(cueClipId(t.cueRule)) ? cueClipId(t.cueRule) : null, stimClipId: material.has(sid) ? sid : null,
      });
    }
    return out;
  }

  /** Timed script of one trial list: events and the planned length of every trial window. */
  function scriptOf(described) {
    const events = []; const lens = [];
    let t = settings.leadInMs;
    described.forEach((d, i) => {
      const start = t;
      if (d.cueRule) {
        events.push({ id: `c${i}`, role: 'cue', index: i, clipId: d.cueClipId, atMs: t, placeholder: { frequency: 440 } });
        t += (d.cueClipId ? buffers.get(d.cueClipId).duration * 1000 : settings.cueDurationMsFallback) + prepMs;
      }
      events.push({ id: `s${i}`, role: 'stimulus', index: i, clipId: d.stimClipId, atMs: t, placeholder: { frequency: 880 } });
      t += winEnd + itiMs;
      lens.push(t - start);
    });
    return { events, lens, endMs: t };
  }

  return {
    id: ACTIVITY_ID,
    blocks: () => blocks,

    async load(ctx) {
      practice = settings.practiceEnabled ? fixedPracticeTrials() : []; // four fixed practice problems
      // every block gets at least one switch event (blockRules.js; the legacy generator itself is unchanged); practice is not touched
      blocks = Array.from({ length: volume.blocks }, (_, b) => ensureSwitches(generate(volume.itemsPerBlock, settings.level.cueInterval, seed + b, settings.generator), seed + b).trials);
      ctx.recorder.set('sessionSeed', seed);
      const needed = new Set([...practice, ...blocks.flat()].flatMap((t) => [stimClipId(t.shape, t.direction), t.cueRule ? cueClipId(t.cueRule) : null]).filter(Boolean));
      for (const id of needed) if (material.has(id)) await loadBuffer(id);
    },

    async intro(ctx) { await guarded(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal); },

    async practice(ctx) {
      if (practice.length === 0) return;
      for (let i = 0; i < practice.length; i += 1) {
        const t = practice[i];
        const id = `practice${i + 1}`;
        const result = await ctx.runProblem(id, (run) => playBlock(ctx, id, [t], true, run));
        if (settings.practiceShowCorrectAnswer && !result?.skipped) {
          const u = result.units[0];
          await guarded(ui.showPracticeFeedback?.({
            title: `연습 ${i + 1} / ${practice.length}`,
            items: [{ label: `${RULE_NAMES[t.rule]}: ${t.stimulusWord}`, pressed: u.attrs.pressed ? [u.attrs.pressed] : [], expected: [t.correct], correct: u.tags.includes('COR') && !u.tags.some((g) => g !== 'COR' && g !== 'MUL') }],
          }), ctx.signal);
        }
      }
      await guarded(ui.showPracticeDone?.(), ctx.signal);
    },

    blockCount: () => volume.blocks,
    async runBlock(ctx, b) { await ctx.runProblem(`b${b + 1}`, (run) => playBlock(ctx, `b${b + 1}`, blocks[b], false, run)); },
    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playBlock(ctx, trialId, trials, isPractice, { signal, attempt }) {
    const described = await describeTrials(trials);
    const script = scriptOf(described);
    ui.showStatus?.('playing', { text: '단서를 기억하고, 소리에 맞게 키를 누르세요.' });
    const run = await playScript({ audio: ctx.audio, clock: ctx.clock, loadBuffer, events: script.events, endMs: script.endMs, keyTarget, wait, signal });
    const presented = presentedOf(trialId, run.events, (id) => material.sha256(id));
    const result = unitsOfBlock({ trialId, trials: described, windowLensMs: script.lens }, presented, run.presses, settings);
    ctx.recorder.addRaw({ type: 'block', trialId, practice: isPractice, windowLensMs: script.lens, trials: described });
    addPressesRaw(ctx, trialId, run.presses);
    presented.forEach((p) => ctx.recorder.addPresented(p));
    result.forEach((u) => ctx.recorder.addUnit(u));
    trials.forEach(() => ctx.completeTrial());
    if (onJudgment && !isPractice) {
      await guarded(onJudgment({ trialId, attempt, units: result, presses: run.presses, onsets: run.events.filter((e) => e.role === 'stimulus').map((e) => e.onsetMs), windows: { responseWindowMs: settings.responseWindowMs } }), signal);
    }
    return { units: result };
  }
}

/** Units of one block from the described trials, the presented onsets and the presses (used live and for re-scoring). */
export function unitsOfBlock(block, presented, presses, settings) {
  const stimOnsets = onsetsOf(presented, block.trialId, 'stimulus');
  const firstOnset = block.trials.map((d, i) => {
    const cue = presented.find((p) => p.trialId === block.trialId && p.role === 'cue' && p.index === i);
    return cue ? (cue.onsetPerfMs ?? cue.scheduledMs) : stimOnsets[i];
  });
  const windows = firstOnset.map((a, i) => [a, i + 1 < firstOnset.length ? firstOnset[i + 1] : a + block.windowLensMs[i]]);
  return tagTrials(block.trials, stimOnsets, windows, presses, { responseWindowMs: settings.responseWindowMs }, { trialId: block.trialId });
}

/** Re-make the units from a SAVED record: must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented, settings } = record.data;
  return raw.filter((r) => r.type === 'block').flatMap((block) => unitsOfBlock(block, presented, pressesOf(raw, block.trialId), settings));
}
