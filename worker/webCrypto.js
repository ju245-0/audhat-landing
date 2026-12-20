// The crypto of the Workers entry: same names and same stored formats as server/security.js (nodeCrypto), so a database can be used by either server.
//   tokenHash      HMAC-SHA256(pepper, token), hex            -> WebCrypto (crypto.subtle)
//   newToken       random bytes, base64url                    -> crypto.getRandomValues
//   hashPassword   scrypt$N$r$p$salt$hash (same parameters)   -> node:crypto scrypt (needs the nodejs_compat flag; WebCrypto has no scrypt)
// The CPU time of one scrypt on Cloudflare is NOT verified here (deploy check needed, see docs/d1_port_log.md). The parameters are unchanged on purpose.
import { scrypt, timingSafeEqual } from 'node:crypto';

export const DEFAULT_SCRYPT = Object.freeze({ N: 16384, r: 8, p: 1 });
const KEYLEN = 32;

/** Cost of NEW password hashes from the environment (AUDHAT_SCRYPT_N / _R / _P, text). Unset = the defaults above (the same as the Node server). Existing hashes keep the cost they were made with (it is stored in the hash).
 *  A bad value throws, so a typo cannot silently weaken or break hashing: N a power of two from 1024 to 1048576, r 1..32, p 1..16. */
export function scryptParamsFromEnv(env = {}) {
  const out = { ...DEFAULT_SCRYPT };
  for (const [key, name, ok] of [['N', 'AUDHAT_SCRYPT_N', (n) => Number.isInteger(n) && n >= 1024 && n <= 1048576 && (n & (n - 1)) === 0], ['r', 'AUDHAT_SCRYPT_R', (n) => Number.isInteger(n) && n >= 1 && n <= 32], ['p', 'AUDHAT_SCRYPT_P', (n) => Number.isInteger(n) && n >= 1 && n <= 16]]) {
    const raw = env[name];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const n = Number(String(raw).trim());
    if (!ok(n)) throw new Error(`${name} has an unusable value`);
    out[key] = n;
  }
  return out;
}
const enc = new TextEncoder();
const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const b64url = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const derive = (password, salt, keylen, o) => new Promise((resolve, reject) => scrypt(password, salt, keylen, o, (e, k) => (e ? reject(e) : resolve(k))));

export function createWebCrypto(pepper, scryptParams = DEFAULT_SCRYPT) {
  const SCRYPT = { ...scryptParams, keylen: KEYLEN };
  if (typeof pepper !== 'string' || pepper.length === 0) throw new Error('AUDHAT_TOKEN_PEPPER is required');
  let key; // imported once per isolate
  const hmacKey = () => (key ??= crypto.subtle.importKey('raw', enc.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
  const tokenHash = async (token) => hex(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(String(token))));
  const newToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
  const hashPassword = async (password) => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const k = await derive(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, b64(salt), b64(k)].join('$');
  };
  const verifyPassword = async (password, stored) => {
    try {
      const [kind, N, r, p, salt, hash] = String(stored).split('$');
      if (kind !== 'scrypt') return false;
      const want = unb64(hash);
      const got = await derive(password, unb64(salt), want.length, { N: Number(N), r: Number(r), p: Number(p) });
      return got.length === want.length && timingSafeEqual(got, want);
    } catch { return false; }
  };
  let dummy; // computed on first use (a hash at start-up would cost CPU on every cold start)
  const dummyHash = async () => (dummy ??= await hashPassword(newToken(8)));
  return Object.freeze({ tokenHash, newToken, hashPassword, verifyPassword, dummyHash });
}
