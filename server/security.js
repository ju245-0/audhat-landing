// Hashing, tokens, loginId and password rules. No third-party dependency (node:crypto only).
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const PEPPER = () => process.env.AUDHAT_TOKEN_PEPPER ?? '';
/** Stored form of every token (session cookie, invite code): only this hash is kept in the database. */
export const tokenHash = (token) => createHmac('sha256', PEPPER()).update(String(token)).digest('hex');
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

// ---- password hashing (scrypt): scrypt$N$r$p$salt$hash
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };
export function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
export function verifyPassword(password, stored) {
  try {
    const [kind, N, r, p, salt, hash] = String(stored).split('$');
    if (kind !== 'scrypt') return false;
    const want = Buffer.from(hash, 'base64');
    const got = scryptSync(password, Buffer.from(salt, 'base64'), want.length, { N: Number(N), r: Number(r), p: Number(p) });
    return got.length === want.length && timingSafeEqual(got, want);
  } catch { return false; }
}
/** Used for unknown ids so a wrong id costs the same time as a wrong password. */
// Made on first use, not at import: Cloudflare Workers forbid random numbers and heavy work in the global scope of a module.
let dummy = null;
export const dummyHash = () => (dummy ??= hashPassword(newToken(8)));
/** The crypto the domain code (services.js) uses by default: node:crypto. Each function may be async; the Workers entry passes WebCrypto versions (worker/webCrypto.js) with the same names. */
export const nodeCrypto = Object.freeze({ tokenHash, newToken, hashPassword, verifyPassword, dummyHash });

// ---- loginId: trim, then lowercase, then validate. Stored and shown in lowercase.
export const LOGIN_ID_RE = /^[a-z0-9._-]{4,32}$/;
export const normalizeLoginId = (raw) => (typeof raw === 'string' ? raw.trim().toLowerCase() : '');
export function checkLoginId(raw) {
  const id = normalizeLoginId(raw);
  if (!LOGIN_ID_RE.test(id)) return { ok: false, loginId: id, error: '아이디는 4~32자, 영문 소문자·숫자·마침표(.)·밑줄(_)·하이픈(-)만 쓸 수 있어요 (대문자는 소문자로 바뀌어요)' };
  return { ok: true, loginId: id };
}

// ---- password policy: >= 8 chars, case-sensitive, not the loginId (any case), not in the common list. No composition rules.
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;
const COMMON = `123456 1234567 12345678 123456789 1234567890 12345678910 11111111 111111111 1111111111 00000000 000000000 0000000000 88888888 99999999 12121212 12341234 12344321 87654321 98765432 123123123 1q2w3e4r 1q2w3e4r5t 1qaz2wsx 1qazxsw2 qazwsxedc q1w2e3r4 q1w2e3r4t5 zaq12wsx
password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword pass1234 pass12345 passpass admin123 admin1234 administrator adminadmin letmein letmein1 letmein123 welcome welcome1 welcome123 iloveyou iloveyou1 iloveyou123 monkey123 dragon123 sunshine princess football baseball superman batman trustno1 master123 hello123 hello1234 helloworld
qwerty qwerty1 qwerty12 qwerty123 qwerty1234 qwertyui qwertyuiop qwertyuio qwer1234 qwer12345 asdfghjk asdfghjkl asdf1234 asdfasdf zxcvbnm zxcvbnm1 zxcv1234 qazwsx12 abc12345 abcd1234 abcd12345 abcdefgh abcdefg1 abcdefgh1 aaaaaaaa aaaaaaaaa abcabcabc test1234 test12345 testtest testpass user1234 login123 changeme changeme1 default1 secret12 secret123
a1b2c3d4 a1234567 a12345678 aa123456 aa12345678 abc123456 asd12345 asdasdasd 123qweasd 123qwe123 qwe12345 qwe123qwe 1234qwer 12345qwert 123456a 123456789a 123456abc 1234abcd 12345abc 11223344 11112222 12345679 13579246 24681357 147258369 159753456 741852963 963852741 987654321 9876543210 123321123 112233445 1122334455
iloveyou2 iloveu12 love1234 loveyou1 lovelove 5201314 woaini1314 aini1314 a123456 a123456789 q123456 q123456789 qq123456 qq123456789 1qaz@wsx 1qaz!qaz zxcvbnm123 mypassword mypass123 password! password@ pa55word pa55w0rd p4ssw0rd 1password
kimchi123 korea123 korea1234 seoul1234 dkssud12 tkddkwk1 rhdiddl1 qwer!234 qwer@1234 asdf!234 asdf@1234 zxcv!234 12qwaszx 12341234a 1234567a 1234567q 1q2w3e4r! 1q2w3e4r@ 1234!@#$ !@#$1234 !qaz2wsx @wsx1qaz`.split(/\s+/).filter(Boolean);
export const COMMON_PASSWORDS = new Set(COMMON.map((p) => p.toLowerCase()));
export function checkPassword(password, loginId = '') {
  if (typeof password !== 'string') return { ok: false, error: '비밀번호를 입력하세요' };
  if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, error: `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 해요` };
  if (password.length > MAX_PASSWORD_LENGTH) return { ok: false, error: `비밀번호는 ${MAX_PASSWORD_LENGTH}자 이하여야 해요` };
  if (loginId && password.toLowerCase() === String(loginId).toLowerCase()) return { ok: false, error: '비밀번호가 아이디와 같을 수 없어요' };
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return { ok: false, error: '너무 흔한 비밀번호예요. 다른 것으로 정해 주세요' };
  return { ok: true };
}

/** Stable JSON text (keys sorted) so the same content always gives the same hash. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
