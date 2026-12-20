// Cheongbaek flags: raw events -> scoring_v3 judgment units. ONE small module so the mapping is easy to change.
//
// PROVISIONAL tag mapping (step 5 part 2; NOT final). Unit = one instruction. Window of instruction i = [onset i, onset i+1);
// the last one = [onset, onset + intervalMs). Legacy attribution and the "late carry-over" rule are kept.
//   exact keys in order ................................ COR   (extra presses beyond the required count: aux MUL)
//   no press on an instruction that needs presses ...... OMI
//   right keys so far but fewer than needed ............ SHT   [ASSUMPTION] legacy called this a "partial OMI"
//   the two keys in swapped order ...................... ORD
//   wrong flag / wrong direction / both ................ FLG / DIR / FLD
//   a forbidden key pressed (negation violated) ........ COM   [ASSUMPTION] legacy NEGV; NEG vs COM is undecided, COM is used
//   any press on a pure-negation instruction ........... COM   [ASSUMPTION] legacy NEGV / EXT both map to COM
//   no press on a pure-negation instruction ............ CRJ
//   the previous instruction's missing key pressed at the start of the next window:
//        previous instruction -> LAT (right but late; legacy LAT), next instruction -> aux CRY
//   presses outside every window ....................... aux ADI on the nearest instruction
// Reaction time = first press minus the decision point (where "올려" / "올리지 마" part), from the estimated decision point.
// Pad keys other than the four flag keys are not answers (raw only). Chatter: the same key within chatterMs of its previous press is dropped.
export const ACTION_KEYS = ['bu', 'bd', 'wu', 'wd'];
const PARTS = { bu: ['blue', 'up'], bd: ['blue', 'down'], wu: ['white', 'up'], wd: ['white', 'down'] };

export function removeChatter(presses, chatterMs) {
  const out = [];
  const last = new Map();
  for (const p of [...presses].sort((a, b) => a.timeStamp - b.timeStamp)) {
    if (chatterMs && last.has(p.key) && p.timeStamp - last.get(p.key) <= chatterMs) continue;
    last.set(p.key, p.timeStamp);
    out.push(p);
  }
  return out;
}

function mismatchCode(pressed, expected) {
  const [pf, pd] = PARTS[pressed];
  const [ef, ed] = PARTS[expected];
  if (pf === ef) return 'DIR';
  if (pd === ed) return 'FLG';
  return 'FLD';
}

/**
 * @param {Array<{itemId, kind, expected: string[], forbidden: string[], decisionMs: number[]|null, decisionSource?: string, onsetMs: number, parts?: Array}>} items
 *        decisionMs = decision point of every part, relative to the item's onset
 * @param {Array<{key, timeStamp}>} presses
 * @param {{chatterMs:number, intervalMs:number, windowLensMs?:number[]}} settings  windowLensMs = length of each window (the last one ends there); missing = intervalMs
 * @param {{trialId?:string, practice?:boolean}} meta
 */
export function tagInstructions(items, presses, settings, meta = {}) {
  const answers = removeChatter(presses.filter((p) => ACTION_KEYS.includes(p.key)), settings.chatterMs);
  const bounds = items.map((it, i) => [it.onsetMs, i + 1 < items.length ? items[i + 1].onsetMs : it.onsetMs + (settings.windowLensMs?.[i] ?? settings.intervalMs)]);
  const per = items.map(() => []);
  const extras = [];
  for (const p of answers) {
    const idx = bounds.findIndex(([a, b]) => a <= p.timeStamp && p.timeStamp < b);
    if (idx < 0) extras.push(p); else per[idx].push({ ...p, late: false });
  }
  // late carry-over: a key the PREVIOUS instruction still needs, pressed at the very start of this window
  const carried = items.map(() => 0);
  for (let i = 1; i < items.length; i += 1) {
    const prevExp = items[i - 1].expected;
    const prevHave = per[i - 1].map((p) => p.key);
    if (prevExp.length === 0 || !prevHave.every((k, j) => k === prevExp[j]) || prevHave.length > prevExp.length) continue;
    const need = prevExp.slice(prevHave.length);
    const curExp = items[i].expected;
    let moved = 0;
    while (moved < per[i].length && moved < need.length && per[i][moved].key === need[moved]
      && !(moved === 0 && curExp.length > 0 && per[i][0].key === curExp[0])) {
      per[i][moved].late = true;
      moved += 1;
    }
    if (moved) {
      per[i - 1].push(...per[i].slice(0, moved));
      per[i] = per[i].slice(moved);
      carried[i] = moved;
    }
  }

  return items.map((item, i) => {
    const ps = per[i];
    const exp = item.expected;
    const tags = [];
    let rt = null;
    let early = false;
    const decisionAbs = (partIndex) => (item.decisionMs ? item.onsetMs + item.decisionMs[partIndex] : null);
    const partsExpected = (item.parts ?? []).map((p, k) => [p, k]).filter(([p]) => !p.negated).map(([, k]) => k);
    const partOfForbidden = (key) => (item.parts ?? []).findIndex((p) => p.negated && p.action === key);
    const violation = ps.find((p) => item.forbidden.includes(p.key));
    const nExtra = Math.max(0, ps.length - exp.length);

    if (exp.length === 0) {
      if (ps.length === 0) tags.push('CRJ');
      else {
        tags.push('COM');
        const first = ps[0];
        const dp = decisionAbs(Math.max(0, partOfForbidden(violation?.key ?? first.key)));
        if (violation && dp !== null) rt = violation.timeStamp - dp;
      }
    } else if (ps.length === 0) {
      tags.push('OMI');
    } else if (violation && !exp.includes(violation.key)) {
      tags.push('COM');
      const k = partOfForbidden(violation.key);
      if (k >= 0 && decisionAbs(k) !== null) rt = violation.timeStamp - decisionAbs(k);
    } else {
      const n = exp.length;
      const got = ps.slice(0, n).map((p) => p.key);
      if (got.length === n && got.every((k, j) => k === exp[j])) {
        const head = ps.slice(0, n);
        if (head.some((p) => p.late)) tags.push('LAT');
        else {
          tags.push('COR');
          const dps = exp.map((_, j) => decisionAbs(partsExpected[j] ?? j));
          if (dps[0] !== null) { rt = head[0].timeStamp - dps[0]; early = head.some((p, j) => p.timeStamp < dps[j]); }
        }
      } else if (got.length < n && got.every((k, j) => k === exp[j])) {
        tags.push('SHT');
      } else if (n === 2 && got.length === 2 && got[0] === exp[1] && got[1] === exp[0]) {
        tags.push('ORD');
      } else {
        const j = got.findIndex((k, idx) => k !== exp[idx]);
        tags.push(mismatchCode(got[j], exp[j]));
      }
      if (nExtra > 0 && tags[0] === 'COR') tags.push('MUL'); // extra presses beyond the needed count (legacy: record only)
    }
    if (carried[i] > 0) tags.push('CRY');
    if (extras.length > 0 && ((i === 0 && extras.some((p) => p.timeStamp < bounds[0][0])) || (i === items.length - 1 && extras.some((p) => p.timeStamp >= bounds[i][1])))) tags.push('ADI');

    return {
      id: `${meta.trialId ?? 'b'}:i${i}`,
      tags,
      measures: { rt_ms: rt },
      attrs: {
        trialId: meta.trialId ?? null, itemId: item.itemId, kind: item.kind, expected: exp, forbidden: item.forbidden,
        pressed: ps.map((p) => p.key), decisionSource: item.decisionSource ?? null, early,
      },
      ...(meta.practice ? { practice: true } : {}),
    };
  });
}
