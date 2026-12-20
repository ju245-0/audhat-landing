// Instruction key (지시키 누르기, id instruction_key) wired to the shared framework.
// Per trial: pause (ITI) -> one spoken instruction sentence ("세모를 두 번 누르고, 네모를 누르지 말고 ...") -> the participant presses
// triangle = pad 5 ("t") / square = pad 2 ("s") and the Space key between instructions -> Enter (after the sound) or a quiet time ends the trial.
// The legacy end rule is kept: end = min(offset + max, max(offset + min, lastPress + idle)); Enter ends early only after the sound finished
// and at least one response key was pressed. The Space and Enter keys are keyboard keys (not on the 6-key pad)  [ASSUMPTION].
//
// Raw saved: {type:'trial', trialId, practice, dsl, clipId, clauseEndMs, endMs}, {type:'press', trialId, key, timeStamp} (t, s, space, enter and the other pad keys);
// presented: role 'instruction' per trial; units from tagging.js (one per instruction).
import { abortableWait, createCodeCapture, createKeyCapture } from '../framework/index.js';
import { guarded, pressesOf } from '../common.js';
import { tagKind } from '../../scoring_v3/tags.js';
import { assembleSession, expectedKeys, parseDsl } from './items.js';
import { tagInstructionKey } from './tagging.js';

export const ACTIVITY_ID = 'instruction_key';
export const GUIDE_TEXT = '문장을 잘 듣고, 횟수에 맞춰 세모 버튼과 네모 버튼을 누르세요. 한 문장 안에서 지시가 하나 끝날 때마다 스페이스를 한 번 누르고, 문장이 끝나고 버튼을 다 누르면 엔터를 누르세요. 누르지 말라고 하면 그 버튼은 누르지 말고 스페이스만 누르세요.';
export const GUIDE_KEYS = ['t', 's', 'space', 'enter'];
const START_LEAD_S = 0.15;

export function trialEndMs(offsetMs, lastPressMs, s) {
  const last = lastPressMs ?? offsetMs;
  return Math.min(offsetMs + s.maxResponseS * 1000, Math.max(offsetMs + s.minResponseS * 1000, last + s.endIdleMs));
}

/**
 * Enter counts only after the sound ended and after at least one response key. Returns the time of the first effective Enter, else null.
 * Legacy rule: Enter is ignored while the clip is playing (the whole clip, including its silent tail of about 1.1-1.2 s after the last word).
 * In the web app the participant pressed Enter right after the last word and had to press it again after the tail (the "double Enter").
 * Step 5 part 10 fix [ASSUMPTION, a deliberate change of the legacy timing]: `soundEndMs` is the END OF THE LAST SPOKEN WORD
 * (onset + last clause end), not the end of the clip. Scoring windows and the automatic trial end still use the end of the clip.
 */
export function effectiveEnter(presses, audioEndMs) {
  const sorted = [...presses].sort((a, b) => a.timeStamp - b.timeStamp);
  const firstResponse = sorted.find((p) => p.key === 't' || p.key === 's' || p.key === 'space');
  if (!firstResponse) return null;
  const e = sorted.find((p) => p.key === 'enter' && p.timeStamp >= audioEndMs && p.timeStamp > firstResponse.timeStamp);
  return e ? e.timeStamp : null;
}

export function createInstructionKeyActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
  fixedBlocks = null, // DEMO: blocks of DSL strings played exactly as given (no assembly); null = the normal assembly
}) {
  let plan = { practice: [], blocks: [] };
  const buffers = new Map();
  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };
  const clipOf = (item) => material.clipOfDsl(item.dsl);

  return {
    id: ACTIVITY_ID,
    plan: () => plan,

    async load(ctx) {
      plan = fixedBlocks
        ? { practice: settings.practiceDsls.map(parseDsl), blocks: fixedBlocks.map((block) => block.map(parseDsl)) }
        : assembleSession(seed, material.dsls(), volume.itemsPerBlock, volume.blocks, settings.practiceDsls, settings.balance);
      ctx.recorder.set('sessionSeed', seed);
      const all = [...plan.practice, ...plan.blocks.flat()];
      const missing = all.filter((it) => !clipOf(it));
      if (missing.length > 0) throw new RangeError(`no audio for: ${missing.map((m) => m.dsl).join(', ')}`);
      for (const it of all) await loadBuffer(clipOf(it).id);
    },

    async intro(ctx) { await guarded(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal); },

    async practice(ctx) {
      for (let i = 0; i < plan.practice.length; i += 1) {
        const id = `practice${i + 1}`;
        const result = await ctx.runProblem(id, (run) => playTrial(ctx, id, plan.practice[i], true, run));
        if (!result?.skipped) { // after EACH practice problem: the sentence, what was pressed, what was right (key images + a mark)
          const item = plan.practice[i];
          await guarded(ui.showPracticeFeedback?.({
            title: `연습 ${i + 1} / ${plan.practice.length}`,
            items: [{ label: material.clipOfDsl(item.dsl)?.text ?? item.dsl, pressed: result.pressedKeys, expected: expectedKeys(item), correct: result.units.every((u) => u.tags.some((t) => tagKind(t) === 'correct') && !u.tags.some((t) => tagKind(t) === 'error')) }],
          }), ctx.signal);
        }
      }
      if (plan.practice.length) await guarded(ui.showPracticeDone?.(), ctx.signal);
    },

    blockCount: () => volume.blocks,

    async runBlock(ctx, b) {
      for (let j = 0; j < plan.blocks[b].length; j += 1) {
        await ctx.runProblem(`b${b + 1}t${j + 1}`, (run) => playTrial(ctx, `b${b + 1}t${j + 1}`, plan.blocks[b][j], false, run));
      }
    },

    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playTrial(ctx, trialId, item, isPractice, { signal, attempt }) {
    const { audio, clock } = ctx;
    const clip = clipOf(item);
    const presses = [];
    ui.showStatus?.('between', { text: '잠시 기다려 주세요.' });
    await wait(settings.itiMs, signal);
    const wake = { resolve: null };
    const onKey = (k) => { presses.push({ key: k.key, timeStamp: k.timeStamp }); wake.resolve?.(); };
    const stops = [createKeyCapture({ target: keyTarget, onKey }), createCodeCapture({ target: keyTarget, codes: { Space: 'space', Enter: 'enter', NumpadEnter: 'enter' }, onKey })];
    try {
      const buffer = await loadBuffer(clip.id);
      const when = audio.now() + START_LEAD_S;
      const perfOf = (w) => audio.ctxToPerfMs(w) ?? clock.now() + (w - audio.now()) * 1000;
      audio.playAt(buffer, when);
      const scheduledMs = perfOf(when);
      ui.showStatus?.('playing', { text: '문장을 듣고 키를 누르세요. (지시마다 스페이스바)' });
      const durationMs = material.durationMs(clip.id) ?? buffer.duration * 1000;
      const lastWordEnd = (clip.clauses ?? []).length ? Math.min(clip.clauses[clip.clauses.length - 1].offset_ms, durationMs) : durationMs;
      await wait(START_LEAD_S * 1000 + durationMs, signal);
      const onsetPerfMs = audio.ctxToPerfMs(when);
      const onsetMs = onsetPerfMs ?? scheduledMs;
      const audioEndMs = onsetMs + durationMs;
      const enterGateMs = onsetMs + lastWordEnd; // Enter is accepted from the end of the last word (see effectiveEnter)
      // response time: legacy end rule, re-armed after every key; Enter ends early (see header)
      for (;;) {
        const responses = presses.filter((p) => p.key === 't' || p.key === 's' || p.key === 'space');
        const last = responses.length ? Math.max(...responses.map((p) => p.timeStamp)) : null;
        const end = trialEndMs(audioEndMs, last, settings);
        const remaining = end - clock.now();
        if ((settings.enterToFinish && effectiveEnter(presses, enterGateMs) !== null) || remaining <= 0) break;
        const woke = new Promise((r) => { wake.resolve = r; });
        await Promise.race([wait(remaining, signal), woke]);
      }
      const responses = presses.filter((p) => p.key === 't' || p.key === 's' || p.key === 'space');
      const last = responses.length ? Math.max(...responses.map((p) => p.timeStamp)) : null;
      const enterAt = settings.enterToFinish ? effectiveEnter(presses, enterGateMs) : null;
      const endMs = enterAt ?? trialEndMs(audioEndMs, last, settings);

      const entry = { trialId, practice: isPractice, dsl: item.dsl, clipId: clip.id, clauseEndMs: (clip.clauses ?? []).map((c) => c.offset_ms), endMs };
      const inTrial = presses.filter((p) => p.timeStamp >= onsetMs && p.timeStamp <= endMs);
      const units = tagInstructionKey(item, inTrial, context(entry, onsetMs), { trialId, practice: isPractice });
      ctx.recorder.addRaw({ type: 'trial', ...entry });
      for (const p of presses) ctx.recorder.addRaw({ type: 'press', trialId, key: p.key, timeStamp: p.timeStamp });
      ctx.recorder.addPresented({ trialId, role: 'instruction', index: 0, clipId: clip.id, sha256: material.sha256(clip.id), scheduledMs, onsetPerfMs });
      units.forEach((u) => ctx.recorder.addUnit(u));
      ctx.completeTrial();
      if (onJudgment && !isPractice) await guarded(onJudgment({ trialId, attempt, units, presses: inTrial, onsets: [onsetMs], windows: { ...settings.judgementWindows, endMs } }), signal);
      return { units, pressedKeys: inTrial.filter((p) => p.key === 't' || p.key === 's' || p.key === 'space').map((p) => p.key) };
    } finally {
      stops.forEach((s) => s.stop());
      audio.stopAll();
    }
  }

  function context(entry, onsetMs) {
    return { chatterMs: settings.chatterMs, windows: settings.judgementWindows, clauseEndMs: entry.clauseEndMs.length ? entry.clauseEndMs : null, audioOnsetMs: onsetMs };
  }
}

/** Re-make the units from a SAVED record: must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented, settings } = record.data;
  return raw.filter((r) => r.type === 'trial').flatMap((t) => {
    const p = presented.find((x) => x.trialId === t.trialId && x.role === 'instruction');
    const onsetMs = p.onsetPerfMs ?? p.scheduledMs;
    const inTrial = pressesOf(raw, t.trialId).filter((x) => x.timeStamp >= onsetMs && x.timeStamp <= t.endMs);
    return tagInstructionKey(parseDsl(t.dsl), inTrial, {
      chatterMs: settings.chatterMs, windows: settings.judgementWindows, clauseEndMs: t.clauseEndMs.length ? t.clauseEndMs : null, audioOnsetMs: onsetMs,
    }, { trialId: t.trialId, practice: t.practice });
  });
}
