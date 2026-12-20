// Korean ordinals for block numbers: 1 -> "첫 번째", 2 -> "두 번째", 3 -> "세 번째", 4 -> "네 번째", 5 -> "다섯 번째", ... 10 -> "열 번째",
// 11 -> "열한 번째", 12 -> "열두 번째", ... 20 -> "스무 번째". The ONE place for this (screens, the spoken phrases and the TTS tool all use it).
// Beyond 20 (the app allows at most 20 blocks) it falls back to the plain "21번째".
// Same rule as legacy core/integration/korean.py (native Korean number prefix before "번째").
const ONES = { 1: '한', 2: '두', 3: '세', 4: '네', 5: '다섯', 6: '여섯', 7: '일곱', 8: '여덟', 9: '아홉' };
const TENS = { 10: '열', 20: '스무' };

/** The word before "번째": 첫, 두, 세, 네, 다섯, ... */
export function ordinalPrefix(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('the number must be an integer >= 1');
  if (n === 1) return '첫';
  if (n > 20) return String(n);
  if (n === 10 || n === 20) return TENS[n];
  return (n > 10 ? '열' : '') + ONES[n % 10];
}

/** "첫 번째", "두 번째" ... (n > 20: "21번째") */
export function ordinal(n) {
  const p = ordinalPrefix(n);
  return n > 20 ? `${p}번째` : `${p} 번째`;
}

/** Replace every "{M}번째" / "N번째" of a text by the spoken ordinal; "{M}" alone is replaced by the number. */
export function withOrdinals(text, m = null) {
  let out = text;
  if (m !== null) out = out.replace('{M}번째', ordinal(m)).replace('{M}', String(m));
  return out.replace(/(\d+)\s*번째/g, (_, d) => ordinal(Number(d)));
}
