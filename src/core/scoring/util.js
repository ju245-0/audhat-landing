// 채점 공통 도구. 파이썬 표준 라이브러리와 같은 결과를 내도록 만든 것들.

/**
 * 파이썬 round(x, nd)와 같은 반올림 (정확한 이진값을 기준으로 정확히 절반이면 짝수 쪽).
 * JS의 toFixed는 정확히 절반일 때 큰 쪽으로 올려서 파이썬과 다르다(예: 0.0625를 소수 3자리로 → 파이썬 0.062, toFixed 0.063).
 * 파이썬 참조 구현(audhat_score.py)이 B를 소수 3자리, S를 소수 1자리로 반올림해서 내보내므로,
 * 비교 테스트에서 JS 값에 같은 반올림을 적용해 "정확히 같은가"를 본다.
 */
export function pyRound(x, nd = 0) {
  if (x === null || x === undefined || !Number.isFinite(x)) return x;
  const negative = x < 0 || Object.is(x, -0); // 파이썬 round(-0.0)은 -0.0 이다
  // toFixed(100)은 이진 실수의 정확한 십진 전개를 준다(이 크기의 값은 100자리 안에 끝난다).
  const [intPart, fracPart] = Math.abs(x).toFixed(100).split('.');
  const keep = fracPart.slice(0, nd);
  const rest = fracPart.slice(nd);
  let digits = BigInt(intPart + keep);
  const first = rest[0];
  const restAfterFirstIsZero = /^0*$/.test(rest.slice(1));
  const up = first > '5' || (first === '5' && !restAfterFirstIsZero) || (first === '5' && restAfterFirstIsZero && digits % 2n === 1n);
  if (up) digits += 1n;
  const s = digits.toString().padStart(nd + 1, '0');
  const text = nd === 0 ? s : `${s.slice(0, s.length - nd)}.${s.slice(s.length - nd)}`;
  const value = Number(text);
  return negative && value !== 0 ? -value : negative ? -0 : value;
}

/** statistics.fmean: 합을 보정 합산(Neumaier)해 개수로 나눈다. 파이썬은 math.fsum을 쓴다. */
export function fmean(values) {
  let sum = 0;
  let c = 0;
  for (const v of values) {
    const t = sum + v;
    c += Math.abs(sum) >= Math.abs(v) ? sum - t + v : v - t + sum;
    sum = t;
  }
  return (sum + c) / values.length;
}

/** statistics.median */
export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** statistics.stdev (표본 표준편차, 값이 2개 이상일 때) */
export function stdev(values) {
  const m = fmean(values);
  const ss = values.reduce((acc, v) => acc + (v - m) ** 2, 0);
  return Math.sqrt(ss / (values.length - 1));
}

/** 분모가 0이면 null(점수가 아니라 "값 없음"). 100.0 * num / den 의 계산 순서도 파이썬과 같다. */
export const rate = (num, den) => (den === 0 ? null : (100.0 * num) / den);

/** 파이썬 len(str)처럼 코드 포인트 개수를 센다. */
export const cpLen = (s) => Array.from(s).length;

/** 두 배열이 같은 원소를 같은 순서로 갖는지 (파이썬 list == list) */
export const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 편집 거리(레벤슈타인). activities/dictation/phonetic.py 의 levenshtein_distance 와 같다. 글자는 코드 포인트 단위. */
export function levenshtein(a, b) {
  if (a === b) return 0;
  const A = Array.from(a);
  const B = Array.from(b);
  if (!A.length) return B.length;
  if (!B.length) return A.length;
  let previous = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) {
    const current = [i, ...new Array(B.length).fill(0)];
    for (let j = 1; j <= B.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[B.length];
}
