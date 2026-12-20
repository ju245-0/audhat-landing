// Play a timed script on the audio clock and collect key presses meanwhile (used by the stream-style activities).
//
//   const run = await playScript({ audio, clock, loadBuffer, events, endMs, startLeadS, keyTarget, padKeys, extraCodes, wait, signal })
//   events: [{ id, role, atMs, clipId | null, placeholder?: {frequency} }]   atMs = planned time from the script start
//   -> { events: [{ ...event, scheduledMs, onsetPerfMs, onsetMs }], presses: [{ key, timeStamp }], startPerfMs }
// onsetMs = onsetPerfMs ?? scheduledMs (the number scoring uses; it is saved so re-scoring gives the same result).
// An event without a clip (clipId null) plays a short WebAudio beep instead (a PLACEHOLDER for a missing sound).
import { createCodeCapture, createKeyCapture } from './keypad.js';

export async function playScript({
  audio, clock, loadBuffer, events, endMs, startLeadS = 0.15, keyTarget, padKeys = true, extraCodes = null, wait, signal,
}) {
  const buffers = new Map();
  for (const e of events) if (e.clipId && !buffers.has(e.clipId)) buffers.set(e.clipId, await loadBuffer(e.clipId));
  const presses = [];
  const stops = [];
  if (padKeys) stops.push(createKeyCapture({ target: keyTarget, onKey: (k) => presses.push({ key: k.key, timeStamp: k.timeStamp }) }));
  if (extraCodes) stops.push(createCodeCapture({ target: keyTarget, codes: extraCodes, onKey: (k) => presses.push({ key: k.key, timeStamp: k.timeStamp }) }));
  try {
    const startWhen = audio.now() + startLeadS;
    const perfOf = (when) => audio.ctxToPerfMs(when) ?? clock.now() + (when - audio.now()) * 1000;
    const startPerfMs = perfOf(startWhen);
    const scheduled = events.map((e) => {
      const when = startWhen + e.atMs / 1000;
      if (e.clipId) audio.playAt(buffers.get(e.clipId), when);
      else audio.beepAt(when, { frequency: e.placeholder?.frequency ?? 660, durationMs: 150 });
      return { event: e, when, scheduledMs: perfOf(when) };
    });
    await wait(startLeadS * 1000 + endMs, signal);
    // read the audio-clock -> performance-clock conversion ONCE per event: these exact numbers are saved and used for scoring
    const out = scheduled.map(({ event, when, scheduledMs }) => {
      const onsetPerfMs = audio.ctxToPerfMs(when);
      return { ...event, scheduledMs, onsetPerfMs, onsetMs: onsetPerfMs ?? scheduledMs };
    });
    return { events: out, presses, startPerfMs };
  } finally {
    stops.forEach((s) => s.stop());
    audio.stopAll();
  }
}
