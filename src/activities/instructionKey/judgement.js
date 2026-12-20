// Instruction-key judgment (preparation only: there is no instruction-key activity yet).
//
// The judgment unit is ONE INSTRUCTION (for example "F twice"), not one press:
//   presses === required  -> COR
//   presses  <  required  -> SHT   (fewer than required; [ASSUMPTION] no press at all is also SHT)
//   presses  >  required  -> INS   (more than required)
// The time criteria (COR / LAT windows) are in src/config/instructionKeyJudgement.json and are all null (not set) for now;
// readers below report "not set" instead of using 0.
import config from '../../config/instructionKeyJudgement.json';

/** Tags for one instruction from the number of presses and the required number. */
export function judgeInstruction(pressCount, requiredCount) {
  if (!Number.isInteger(pressCount) || pressCount < 0) throw new RangeError('pressCount must be an integer >= 0');
  if (!Number.isInteger(requiredCount) || requiredCount < 1) throw new RangeError('requiredCount must be an integer >= 1');
  if (pressCount === requiredCount) return ['COR'];
  return [pressCount < requiredCount ? 'SHT' : 'INS'];
}

/** One scoring_v3 unit for an instruction. attrs hold the facts; the tag comes from judgeInstruction. */
export function instructionUnit({ id, pressCount, requiredCount, key = null, measures = {}, practice = false }) {
  return {
    id, tags: judgeInstruction(pressCount, requiredCount), measures,
    attrs: { requiredCount, pressCount, key },
    ...(practice ? { practice: true } : {}),
  };
}

const windowOf = (w) => {
  const startMs = w.windowStartMs ?? null;
  const endMs = w.windowEndMs ?? null;
  return { startMs, endMs, isSet: startMs !== null && endMs !== null };
};

/** { cor: {startMs, endMs, isSet}, lat: {...} }  (null values stay null; isSet is false until both numbers are there). */
export function judgementWindows(source = config) {
  return { cor: windowOf(source.cor ?? {}), lat: windowOf(source.lat ?? {}) };
}
