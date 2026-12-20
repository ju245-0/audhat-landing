// Voice reaction: raw events -> scoring_v3 judgment units. ONE small module so the mapping is easy to change.
//
// PROVISIONAL tag mapping (decision B of step 5; NOT final):
//   judgment unit = one utterance
//   switch utterance (the voice changes):
//     no press inside its window .............. OMI
//     first press, right answer, <= hitEnd .... HIT
//     first press, right answer, <= lateEnd ... LAT                (late but right)
//     first press, wrong answer ............... WRG   (+ LAT when it was late)
//   non-switch utterance (including the first one):
//     a press inside its window ............... COM
//     no press ................................ CRJ
//   any utterance: a second or later press inside the same judgment target ... aux MUL
//   a press that belongs to no target (before the first onset, or after the window end of the utterance that owns that time) ... aux ADI on the owner
//   INP is NOT used.
//
// Windows are a settings object passed in (copied from the legacy scoring.json, also PROVISIONAL):
//   { hitEndMs, lateEndMs, nextUtteranceMarginMs, earlySuspectMs, duplicatePressMs }
// Window end is capped: end <= (next utterance onset - onset) - nextUtteranceMarginMs (the last utterance has no cap).
// A press belongs to the utterance that is sounding (onset <= t < next onset), as in the legacy attribution.
// Pad key "t" = O, "s" = X. Other pad keys are not answers: they are kept in raw only and never become part of a unit.

export const ANSWER_OF_KEY = Object.freeze({ t: 'O', s: 'X' });

/** Drop a press that repeats the same key within duplicatePressMs of the previous press of that key (button chatter). */
export function removeDuplicatePresses(presses, duplicatePressMs) {
  const lastByKey = new Map();
  return presses.filter((p) => {
    const last = lastByKey.get(p.key);
    lastByKey.set(p.key, p.timeStamp);
    return last === undefined || p.timeStamp - last > duplicatePressMs;
  });
}

/**
 * @param {Array<{index, isTransition, isFirst, correctAnswer, scriptSpeaker?, isReference?, voice?, durationMs}>} utterances
 * @param {number[]} onsetsMs   onset of each utterance on the performance.now() clock
 * @param {Array<{key:string, timeStamp:number}>} presses  every pad key press of the problem (raw)
 * @param {object} windows
 * @param {object} [meta]  { trialId, scriptId, practice }
 * @returns {Array} scoring_v3 units
 */
export function tagUtterances(utterances, onsetsMs, presses, windows, meta = {}) {
  const { hitEndMs, lateEndMs, nextUtteranceMarginMs, earlySuspectMs, duplicatePressMs } = windows;
  const answerPresses = removeDuplicatePresses(
    presses.filter((p) => ANSWER_OF_KEY[p.key] !== undefined).slice().sort((a, b) => a.timeStamp - b.timeStamp),
    duplicatePressMs,
  );

  const owner = (t) => {
    if (t < onsetsMs[0]) return 0; // before the first onset: belongs to no target, recorded on the first utterance
    for (let i = 0; i < onsetsMs.length; i += 1) {
      if (i + 1 === onsetsMs.length || t < onsetsMs[i + 1]) return i;
    }
    return onsetsMs.length - 1;
  };
  const buckets = utterances.map(() => []);
  for (const p of answerPresses) buckets[owner(p.timeStamp)].push(p);

  return utterances.map((u, i) => {
    const onset = onsetsMs[i];
    const cap = i + 1 < onsetsMs.length ? onsetsMs[i + 1] - onset - nextUtteranceMarginMs : Infinity;
    const hitEnd = Math.min(hitEndMs, cap);
    const lateEnd = Math.min(lateEndMs, cap);
    const rtOf = (p) => p.timeStamp - onset;
    const inWindow = buckets[i].filter((p) => rtOf(p) >= 0 && rtOf(p) <= lateEnd);
    const outside = buckets[i].filter((p) => !inWindow.includes(p));
    const tags = [];
    let first = null;

    if (u.isTransition) {
      if (inWindow.length === 0) {
        tags.push('OMI');
      } else {
        first = inWindow[0];
        const right = ANSWER_OF_KEY[first.key] === u.correctAnswer;
        const late = rtOf(first) > hitEnd;
        if (right) tags.push(late ? 'LAT' : 'HIT');
        else { tags.push('WRG'); if (late) tags.push('LAT'); }
      }
    } else if (inWindow.length > 0) {
      first = inWindow[0];
      tags.push('COM');
    } else {
      tags.push('CRJ');
    }
    if (inWindow.length > 1) tags.push('MUL'); // second or later press inside the same judgment target
    if (outside.length > 0) tags.push('ADI'); // press that belongs to no target

    const answer = first ? ANSWER_OF_KEY[first.key] : null;
    return {
      id: `${meta.trialId ?? 'p'}:u${u.index}`,
      tags,
      measures: { rt_ms: first ? rtOf(first) : null },
      attrs: {
        trialId: meta.trialId ?? null, scriptId: meta.scriptId ?? null, utteranceIndex: u.index,
        isTransition: u.isTransition, isFirst: u.isFirst, isReference: u.isReference ?? null, correctAnswer: u.correctAnswer,
        answer, pressCount: inWindow.length, earlySuspect: first !== null && rtOf(first) < earlySuspectMs,
      },
      ...(meta.practice ? { practice: true } : {}),
    };
  });
}
