// Voice-reaction problem builder: a plain-JS port of legacy_python/activities/voice_reaction/problem_builder.py
// (+ the transition rules of scripts_loader.py). Same seed -> same speaker/voice assignment and reference speaker as Python
// (a baseline made from the Python app is compared in the tests).
//
// The builder never knows file names: the caller passes `lookupClip(scriptId, index, voice)` (the stimulus provider) which
// returns { clipId, durationMs, sha256? }.
import { PyRandom } from '../../stimuli/pyRandom.js';

/** [[speaker, text], ...] -> utterances with the transition flags. First utterance is NOT a transition (it must not be answered). */
export function parseScript(lines) {
  let prev = null;
  return lines.map(([speaker, text], index) => {
    const isFirst = prev === null;
    const utterance = { index, speaker, text, prevSpeaker: prev, isFirst, isTransition: !isFirst && speaker !== prev };
    prev = speaker;
    return utterance;
  });
}

/**
 * @param {string} scriptId
 * @param {Array} utterances  output of parseScript
 * @param {(scriptId:string,index:number,voice:string)=>{clipId:string,durationMs:number}} lookupClip
 * @param {number} seed
 * @param {string[]} voicePool
 * @param {string} [mode]  legacy label ("3p")
 */
export function buildProblem(scriptId, utterances, lookupClip, seed, voicePool, mode = '3p') {
  const rng = new PyRandom(seed);
  const speakers = [...new Set(utterances.map((u) => u.speaker))].sort(); // Python sorted(set(...)): code-unit order
  const voices = [...voicePool];
  rng.shuffle(voices);
  const speakerVoiceMap = Object.fromEntries(speakers.map((s, i) => [s, voices[i]])); // zip(): extra voices are unused
  const referenceSpeaker = rng.choice(speakers);

  const problemUtterances = utterances.map((u) => {
    const voice = speakerVoiceMap[u.speaker];
    if (voice === undefined) throw new RangeError(`not enough voices for speaker ${u.speaker}`);
    const clip = lookupClip(scriptId, u.index, voice);
    return {
      index: u.index,
      scriptSpeaker: u.speaker,
      voice,
      isReference: u.speaker === referenceSpeaker,
      prevSpeaker: u.prevSpeaker,
      isFirst: u.isFirst,
      isTransition: u.isTransition,
      // "O" = changes TO the reference voice, "X" = changes to another voice (legacy F / J)
      correctAnswer: u.isTransition ? (u.speaker === referenceSpeaker ? 'O' : 'X') : null,
      clipId: clip.clipId,
      durationMs: clip.durationMs,
    };
  });
  return {
    scriptId, mode, seed, speakerVoiceMap, referenceSpeaker, utterances: problemUtterances,
    n: problemUtterances.length, m: problemUtterances.filter((u) => u.isTransition).length,
  };
}
