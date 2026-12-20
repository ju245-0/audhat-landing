// Shape / direction switch: raw events -> scoring_v3 judgment units. ONE small module so the mapping is easy to change.
//
// PROVISIONAL tag mapping (step 5 part 2; NOT final). Unit = one trial; the FIRST key press of the trial window decides
// (legacy rule). Window values come from a settings object: { responseWindowMs: [150, 2000] } (copied from the legacy config).
//   press earlier than the window start ............. ANT:PREP (before the stimulus: during the cue / prep time)
//                                                      ANT:POST (after the stimulus began but before 150 ms)       [legacy EARLY]
//   press later than the window end ................. LAT                                                         [legacy LATE]
//   right key inside the window ..................... COR
//   wrong key of the SAME rule ...................... WRG                                                         [legacy WRL]
//   key of the OTHER rule, first trial after a switch cue ... SWF                                                 [legacy SWF]
//   key of the OTHER rule, any other trial .......... RMF   (rule maintenance failure; legacy name, registered)   [legacy RMF]
//   no press ........................................ OMI
//   a second or later press in the same trial ....... aux MUL
// Reaction time (rt_ms) = first press minus the onset of the word the CURRENT rule needs (shape word or direction word),
// both estimated by splitting the speech of the stimulus clip by syllables (PROVISIONAL). rt_stim_ms = from the stimulus start.
// A trial whose stimulus sound is missing (placeholder beep instead of the real word) is marked invalid and left out of every calculation.
// Pad keys other than t / s / wu / wd are not answers.
export const ANSWER_KEYS = ['t', 's', 'wu', 'wd'];
const RULE_OF_KEY = { t: 'shape', s: 'shape', wu: 'direction', wd: 'direction' };

/**
 * @param {Array} trials     [{index, rule, cueType, position, correct, otherRuleCorrect, stimulusWord, practice, phase, placeholder?, wordOnsets:{shapeMs,directionMs}}]
 * @param {number[]} stimOnsetsMs   stimulus onset of each trial (performance clock)
 * @param {number[][]} windows      [startMs, endMs) of each trial (from the script)
 * @param {Array<{key,timeStamp}>} presses
 * @param {{responseWindowMs:[number,number]}} settings
 */
export function tagTrials(trials, stimOnsetsMs, windows, presses, settings, meta = {}) {
  const [lo, hi] = settings.responseWindowMs;
  const answers = presses.filter((p) => ANSWER_KEYS.includes(p.key)).sort((a, b) => a.timeStamp - b.timeStamp);
  const units = trials.map((t, i) => {
    const [a, b] = windows[i];
    const mine = answers.filter((p) => a <= p.timeStamp && p.timeStamp < b);
    const tags = [];
    let rt = null;
    let rtStim = null;
    let pressed = null;
    let otherRuleKeyCorrect = null;
    if (mine.length === 0) tags.push('OMI');
    else {
      const first = mine[0];
      pressed = first.key;
      rtStim = first.timeStamp - stimOnsetsMs[i];
      if (rtStim < lo) { tags.push(rtStim < 0 ? 'ANT:PREP' : 'ANT:POST'); rt = rtStim; }
      else if (rtStim > hi) { tags.push('LAT'); rt = rtStim; }
      else {
        const ruleOff = t.rule === 'shape' ? t.wordOnsets.shapeMs : t.wordOnsets.directionMs;
        rt = rtStim - ruleOff;
        if (first.key === t.correct) tags.push('COR');
        else if (RULE_OF_KEY[first.key] === t.rule) tags.push('WRG');
        else {
          otherRuleKeyCorrect = first.key === t.otherRuleCorrect;
          tags.push(t.position === 0 && t.cueType === 'switch' ? 'SWF' : 'RMF');
        }
      }
      if (mine.length > 1) tags.push('MUL');
    }
    return {
      id: `${meta.trialId ?? 'b'}:t${t.index}`,
      tags,
      measures: { rt_ms: rt, rt_stim_ms: rtStim },
      attrs: {
        trialId: meta.trialId ?? null, rule: t.rule, cueType: t.cueType, position: t.position, stimulus: t.stimulusWord, correctKey: t.correct,
        pressed, pressCount: mine.length, otherRuleKeyCorrect, phase: t.phase ?? null, postSwitchErrorRun: false, placeholderStimulus: Boolean(t.placeholder),
      },
      ...(t.practice ? { practice: true } : {}),
      ...(t.placeholder ? { invalid: true } : {}),
    };
  });
  // errors that continue after a failed switch until the next correct trial are only marked (not a separate error type)
  let inRun = false;
  for (const u of units) {
    if (u.tags.includes('SWF')) inRun = true;
    else if (u.tags.includes('COR')) inRun = false;
    else if (inRun) u.attrs.postSwitchErrorRun = true;
  }
  return units;
}
