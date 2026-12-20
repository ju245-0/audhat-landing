// Song word (노래 속 단어 찾기): raw events -> scoring_v3 judgment units. ONE small module so the mapping is easy to change.
//
// Unit = one target word occurrence in the song (the opportunity). The participant presses the Space key when they hear the target word
// (legacy input; the web activity list said "6-key pad" - the legacy Space key is used  [ASSUMPTION]).
// PROVISIONAL mapping (step 5 part 2; NOT final), windows from a settings object copied from the legacy scoring.json:
//   { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 }
//   first press in [onset, onset + hitEnd] ........ HIT
//   first press after that, up to + lateTolerance ... LAT      (late hit)
//   no press in the window .......................... OMI
//   a second or later press in the same window ...... aux MUL
//   a press that belongs to no target window ........ aux ADI on the nearest earlier target (the first one when it is before all)
// Each window end is capped at (next target onset - nextTargetMarginMs). A press is given to the earliest target whose window holds it.
// The post-song count report (a typed number) is NOT part of this step (free-text input: step 7).
export function windowsOf(onsetsMs, s) {
  return onsetsMs.map((onset, i) => {
    const cap = i + 1 < onsetsMs.length ? onsetsMs[i + 1] - onset - s.nextTargetMarginMs : Infinity;
    return { hitEnd: Math.min(s.hitEndMs, cap), lateEnd: Math.min(s.hitEndMs + s.lateToleranceMs, cap) };
  });
}

/**
 * @param {number[]} targetOnsetsMs  onset of each target on the performance clock (song onset + target time)
 * @param {Array<{key,timeStamp}>} presses
 */
export function tagTargets(targetOnsetsMs, presses, settings, meta = {}) {
  const wins = windowsOf(targetOnsetsMs, settings);
  const space = presses.filter((p) => p.key === 'space').sort((a, b) => a.timeStamp - b.timeStamp);
  const mine = targetOnsetsMs.map(() => []);
  const stray = [];
  for (const p of space) {
    const k = targetOnsetsMs.findIndex((o, i) => p.timeStamp - o >= 0 && p.timeStamp - o <= wins[i].lateEnd);
    if (k < 0) stray.push(p); else mine[k].push(p);
  }
  const owner = (t) => {
    let k = 0;
    targetOnsetsMs.forEach((o, i) => { if (o <= t) k = i; });
    return k;
  };
  const strayBy = targetOnsetsMs.map(() => 0);
  for (const p of stray) strayBy[owner(p.timeStamp)] += 1;
  return targetOnsetsMs.map((onset, i) => {
    const ps = mine[i];
    const tags = [];
    let rt = null;
    if (ps.length === 0) tags.push('OMI');
    else {
      rt = ps[0].timeStamp - onset;
      tags.push(rt <= wins[i].hitEnd ? 'HIT' : 'LAT');
      if (ps.length > 1) tags.push('MUL');
    }
    if (strayBy[i] > 0) tags.push('ADI');
    return {
      id: `${meta.trialId ?? 's'}:w${i}`,
      tags,
      measures: { rt_ms: rt },
      attrs: { trialId: meta.trialId ?? null, targetIndex: i, pressCount: ps.length, strayPresses: strayBy[i], packId: meta.packId ?? null },
      ...(meta.practice ? { practice: true } : {}),
    };
  });
}
