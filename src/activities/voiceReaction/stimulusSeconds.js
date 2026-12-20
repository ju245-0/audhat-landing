// How many seconds one voice-reaction problem needs, from the real clip durations (feeds the time-budget estimator).
// A problem = all utterances played back to back with gapMs between them. The voice assignment is random per problem,
// so the estimate uses the mean over the voice pool for each utterance. The final utterance has no gap after it.
export function problemSeconds(utterances, scriptId, lookupClip, voicePool, gapMs) {
  const meanMs = (u) => voicePool.reduce((sum, v) => sum + lookupClip(scriptId, u.index, v).durationMs, 0) / voicePool.length;
  const audioMs = utterances.reduce((sum, u) => sum + meanMs(u), 0);
  return (audioMs + gapMs * Math.max(0, utterances.length - 1)) / 1000;
}

/** Mean problem length (seconds) over every script of the material returned by provider.voiceReaction(). */
export function averageProblemSeconds(material) {
  const { scripts, scriptIds, lookupClip, settings } = material;
  const all = scriptIds.map((id) => problemSeconds(scripts[id], id, lookupClip, settings.voicePool, settings.gapMs));
  return all.reduce((a, b) => a + b, 0) / all.length;
}
