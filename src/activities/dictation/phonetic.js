// Port of legacy_python/activities/dictation/phonetic.py (rules unchanged): jamo decomposition, edit distance, "phonetically similar",
// and a simple standard-pronunciation conversion (liaison + palatalization).
const HANGUL_BASE = 0xAC00;
const HANGUL_LAST = 0xD7A3;
const CHOSUNG = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const JUNGSUNG = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const JONGSUNG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];

/** Jamo edit-distance ratio at or below which two words count as phonetically similar (legacy PHONETIC_SIMILARITY_THRESHOLD_RATIO). */
export const PHONETIC_SIMILARITY_THRESHOLD_RATIO = 0.4;

export function decomposeToJamo(text) {
  const out = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code >= HANGUL_BASE && code <= HANGUL_LAST) {
      const offset = code - HANGUL_BASE;
      const cho = Math.floor(offset / (21 * 28));
      const jung = Math.floor((offset % (21 * 28)) / 28);
      const jong = offset % 28;
      out.push(CHOSUNG[cho], JUNGSUNG[jung]);
      if (JONGSUNG[jong]) out.push(JONGSUNG[jong]);
    } else out.push(ch);
  }
  return out.join('');
}

/** Edit distance over code points (Python strings are code point sequences). */
export function levenshteinDistance(a, b) {
  if (a === b) return 0;
  const x = [...a];
  const y = [...b];
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i += 1) {
    const cur = [i, ...new Array(y.length).fill(0)];
    for (let j = 1; j <= y.length; j += 1) {
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

export function isPhoneticallySimilar(a, b, thresholdRatio = PHONETIC_SIMILARITY_THRESHOLD_RATIO) {
  const ja = decomposeToJamo(a);
  const jb = decomposeToJamo(b);
  if (ja === '' && jb === '') return true;
  const distance = levenshteinDistance(ja, jb);
  return distance <= thresholdRatio * Math.max([...ja].length, [...jb].length);
}

const SIMPLE_LIAISON = new Set([...'ㄱㄲㄴㄷㄹㅁㅂㅅㅆㅈㅊㅋㅌㅍ']);
const CHOSUNG_INDEX = new Map(CHOSUNG.map((c, i) => [c, i]));
const PALATALIZATION = { ㄷ: 'ㅈ', ㅌ: 'ㅊ' };

/** Liaison (standard pronunciation article 13) + palatalization (article 17) only. Example: "일은" -> "이른". */
export function toStandardPronunciation(text) {
  const syl = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code >= HANGUL_BASE && code <= HANGUL_LAST) {
      const offset = code - HANGUL_BASE;
      syl.push([Math.floor(offset / (21 * 28)), Math.floor((offset % (21 * 28)) / 28), offset % 28]);
    } else syl.push(ch);
  }
  for (let i = 0; i < syl.length - 1; i += 1) {
    const cur = syl[i];
    const nxt = syl[i + 1];
    if (!Array.isArray(cur) || !Array.isArray(nxt)) continue;
    if (CHOSUNG[nxt[0]] !== 'ㅇ') continue;
    const jong = JONGSUNG[cur[2]];
    if (Object.hasOwn(PALATALIZATION, jong) && JUNGSUNG[nxt[1]] === 'ㅣ') {
      nxt[0] = CHOSUNG_INDEX.get(PALATALIZATION[jong]);
      cur[2] = 0;
    } else if (SIMPLE_LIAISON.has(jong)) {
      nxt[0] = CHOSUNG_INDEX.get(jong);
      cur[2] = 0;
    }
  }
  return syl.map((s) => (Array.isArray(s) ? String.fromCodePoint(HANGUL_BASE + (s[0] * 21 + s[1]) * 28 + s[2]) : s)).join('');
}
