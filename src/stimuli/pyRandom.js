// Port of the parts of Python's `random.Random` that the legacy problem builders use, so the same seed gives the
// same problem as the Python app: seed(int), shuffle(list), choice(list), randrange-like randbelow(n), random().
// Algorithm: MT19937 seeded with init_by_array (what CPython does for an int seed).
const N = 624;
const M = 397;

function initGenrand(mt, s) {
  mt[0] = s >>> 0;
  for (let i = 1; i < N; i += 1) {
    const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
  }
}

function initByArray(mt, key) {
  initGenrand(mt, 19650218);
  let i = 1;
  let j = 0;
  for (let k = Math.max(N, key.length); k > 0; k -= 1) {
    const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
    i += 1; j += 1;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (let k = N - 1; k > 0; k -= 1) {
    const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
    mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
    i += 1;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
  }
  mt[0] = 0x80000000;
}

/** 32-bit little-endian chunks of |seed| (CPython's key for an int seed; 0 -> [0]). */
function seedKey(seed) {
  let n = BigInt(seed);
  if (n < 0n) n = -n;
  const key = [];
  do { key.push(Number(n & 0xffffffffn)); n >>= 32n; } while (n > 0n);
  return key;
}

export class PyRandom {
  constructor(seed) {
    if (!Number.isSafeInteger(seed) && typeof seed !== 'bigint') throw new TypeError('seed must be an integer');
    this.mt = new Uint32Array(N);
    this.index = N;
    initByArray(this.mt, seedKey(seed));
  }

  nextUint32() {
    const mt = this.mt;
    if (this.index >= N) {
      let kk = 0;
      const mix = (a, b, c) => (((a & 0x80000000) | (b & 0x7fffffff)) >>> 1) ^ ((b & 1) ? 0x9908b0df : 0) ^ c;
      for (; kk < N - M; kk += 1) mt[kk] = mix(mt[kk], mt[kk + 1], mt[kk + M]) >>> 0;
      for (; kk < N - 1; kk += 1) mt[kk] = mix(mt[kk], mt[kk + 1], mt[kk + (M - N)]) >>> 0;
      mt[N - 1] = mix(mt[N - 1], mt[0], mt[M - 1]) >>> 0;
      this.index = 0;
    }
    let y = mt[this.index]; this.index += 1;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /** float in [0, 1) with 53 bits, as Python's random(). */
  random() {
    const a = this.nextUint32() >>> 5;
    const b = this.nextUint32() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }

  /** integer in [0, n) as Python's _randbelow (n up to 2^32). */
  randbelow(n) {
    if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new RangeError('randbelow needs 0 < n <= 2^32');
    const k = 32 - Math.clz32(n); // n.bit_length() (n < 2^32)
    const draw = () => (k === 32 ? this.nextUint32() : this.nextUint32() >>> (32 - k));
    let r = draw();
    while (r >= n) r = draw();
    return r;
  }

  /** In-place shuffle, same swaps as Python's shuffle. Returns the list. */
  shuffle(list) {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = this.randbelow(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  choice(list) {
    if (list.length === 0) throw new RangeError('cannot choose from an empty list');
    return list[this.randbelow(list.length)];
  }
}
