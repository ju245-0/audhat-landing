// Instruction key: raw events -> scoring_v3 judgment units. ONE small module so the mapping is easy to change.
//
// Unit = ONE INSTRUCTION (not one press). The response is split into segments by the Space key (the delimiter the legacy
// activity uses): segment k belongs to instruction k.
// PROVISIONAL mapping (step 5 part 2; NOT final):
//   positive instruction (needs N presses of its key):
//     right-key presses === N and no other key ... COR   (judgeInstruction from the part 1 module)
//     right-key presses  <  N ..................... SHT
//     right-key presses  >  N ..................... INS
//     any press of the other key in the segment ... WRG instead of COR (added to SHT / INS when those apply)   [ASSUMPTION]
//   negated instruction ("do not press"): no press ... CRJ ; any press ... COM    [ASSUMPTION: legacy "Negation violation"; NEG vs COM undecided]
//   segments count different from the number of instructions: the units still follow segment order; extra segments' presses
//   are aux ADI on the last instruction; attrs.alignmentFailed is true.                                       [ASSUMPTION]
// Time criteria (COR / LAT windows) come from src/config/instructionKeyJudgement.json; null = NOT SET (no time criterion applied).
// When both windows are set: the first press of the instruction is measured from the end of that instruction's audio (clause end).
// A COR whose first press is outside the COR window becomes LAT when it lies inside the LAT window.
import { instructionUnit } from './judgement.js';

export const SEGMENT_KEYS = ['t', 's']; // F, J
const KEY_OF = { F: 't', J: 's' };

export function removeChatter(presses, chatterMs) {
  const out = [];
  const last = new Map();
  for (const p of [...presses].sort((a, b) => a.timeStamp - b.timeStamp)) {
    if (chatterMs && last.has(p.key) && p.timeStamp - last.get(p.key) <= chatterMs) { last.set(p.key, p.timeStamp); continue; }
    last.set(p.key, p.timeStamp);
    out.push(p);
  }
  return out;
}

/**
 * @param {{instructions:[{neg,key,count}], required:number[]}} item
 * @param {Array<{key,timeStamp}>} presses      keys t / s / space (anything else is ignored)
 * @param {{chatterMs:number, windows:{cor,lat}, clauseEndMs?:number[]|null, audioOnsetMs:number}} context
 */
export function tagInstructionKey(item, presses, context, meta = {}) {
  const usable = removeChatter(presses.filter((p) => p.key === 't' || p.key === 's' || p.key === 'space'), context.chatterMs);
  const segments = [[]];
  for (const p of usable) { if (p.key === 'space') segments.push([]); else segments[segments.length - 1].push(p); }
  const n = item.instructions.length;
  const aligned = segments.length === n;
  const extraPresses = segments.slice(n).flat();
  const { cor, lat } = context.windows ?? {};

  return item.instructions.map((ins, k) => {
    const seg = segments[k] ?? [];
    const key = KEY_OF[ins.key];
    const right = seg.filter((p) => p.key === key).length;
    const wrong = seg.length - right;
    const required = item.required[k];
    let tags;
    if (ins.neg) tags = seg.length === 0 ? ['CRJ'] : ['COM'];
    else {
      tags = [...instructionUnit({ id: 'x', pressCount: right, requiredCount: required }).tags];
      if (wrong > 0) tags = tags[0] === 'COR' ? ['WRG'] : [...tags, 'WRG'];
    }
    let rt = null;
    const refMs = context.clauseEndMs?.[k] ?? null;
    if (seg.length > 0 && refMs !== null) rt = seg[0].timeStamp - (context.audioOnsetMs + refMs);
    const timeNote = { outsideCorWindow: false };
    if (tags[0] === 'COR' && cor?.isSet && rt !== null && (rt < cor.startMs || rt > cor.endMs)) {
      timeNote.outsideCorWindow = true;
      if (lat?.isSet && rt >= lat.startMs && rt <= lat.endMs) tags = ['LAT'];
    }
    if (k === n - 1 && extraPresses.length > 0) tags.push('ADI');
    return {
      id: `${meta.trialId ?? 't'}:k${k}`,
      tags,
      measures: { rt_ms: rt },
      attrs: {
        trialId: meta.trialId ?? null, dsl: item.dsl, instructionIndex: k, requiredCount: required, negated: ins.neg, key: ins.key,
        rightPresses: right, wrongPresses: wrong, alignmentFailed: !aligned, ...timeNote,
      },
      ...(meta.practice ? { practice: true } : {}),
    };
  });
}
