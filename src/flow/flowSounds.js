// Sounds of the daily flow: the activity guide, the block reward / activity end phrase and the song cue (clips of public/audio/flow,
// made by tools/audio/generate_tts.py, PROVISIONAL like the rest of legacy-v0). A clip that is missing or cannot play is never an
// error: play() returns null and the screen keeps its text-only behavior.

/** { guideS, rewardS, endS } in seconds for one activity from a provider.flowSounds() table, or null when a clip is missing (then the assumed times apply). */
export function clipSeconds(table, activityId, phrases = 5, blocks = 5) {
  const guide = table.guide(activityId)?.durationMs;
  const end = table.end(activityId)?.durationMs;
  const rewards = [];
  for (let k = 1; k <= phrases; k += 1) for (let m = 1; m <= blocks; m += 1) { const d = table.reward(k, m)?.durationMs; if (d) rewards.push(d); }
  if (!guide || !end || rewards.length === 0) return null;
  return { guideS: guide / 1000, rewardS: rewards.reduce((a, b) => a + b, 0) / rewards.length / 1000, endS: end / 1000 };
}

/**
 * @param {object} o
 * @param {object} o.provider  stimulus provider ( flowSounds(), loadClip() )
 * @param {object} o.audio     createAudioPlayback()
 */
export function createFlowSounds({ provider, audio }) {
  let table = null;
  const lookup = async () => { table ??= await provider.flowSounds(); return table; };
  return {
    lookup,
    /** Start a clip now. Returns { durationMs, stop() } or null (no clip, audio not running, decode problem). */
    async play(ref) {
      if (!ref) return null;
      try {
        const { buffer } = await provider.loadClip('flow', ref.clipId);
        const handle = audio.playAt(buffer, audio.now() + 0.05);
        return { durationMs: Math.round(buffer.duration * 1000), stop: handle.stop, ref };
      } catch {
        return null;
      }
    },
  };
}
