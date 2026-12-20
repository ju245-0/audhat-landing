// DEV ONLY: fills an (empty) database with throwaway local accounts and clearly synthetic records, using the server's own service functions
// (hashing, validation, codes, linking). Never part of the production server build (see vite.seed.config.js and docs/run-locally.md).
import { readFileSync } from 'node:fs';
import { createServices } from '../../server/services.js';
import preset from '../../src/config/designerPreset.json';
import { syntheticRawDay } from './rawDay.js';
import { tagSentence } from '../../src/activities/dictation/tagging.js';

// The shared dev password comes from the environment (AUDHAT_DEV_PASSWORD) or from the git-ignored file .dev-password (first line); it is never stored in the repo.
function devPassword() {
  const fromEnv = process.env.AUDHAT_DEV_PASSWORD;
  if (fromEnv) return fromEnv;
  try {
    const fromFile = readFileSync(new URL('../../.dev-password', import.meta.url), 'utf8').split(/\r?\n/)[0].trim();
    if (fromFile) return fromFile;
  } catch { /* no file */ }
  throw new Error('Set AUDHAT_DEV_PASSWORD or put a password on the first line of the git-ignored file .dev-password (see docs/run-locally.md).');
}
const devAccount = (loginId) => ({ loginId, get password() { return devPassword(); } });

export const DEV_ACCOUNTS = Object.freeze({
  admin: devAccount('dev.admin'),
  expert1: devAccount('dev.expert1'),
  expert2: devAccount('dev.expert2'),
  kid1: devAccount('dev.kid1'),
  kid2: devAccount('dev.kid2'),
  kid4: devAccount('dev.kid4'),
  cg1: devAccount('dev.cg1'),
});

const ACTIVITIES = [['cheongbaek_flags', '청기백기'], ['voice_reaction', '목소리 반응하기'], ['dictation', '받아 말하기']];
const dayText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** One SYNTHETIC session record (made-up numbers; the note inside says so). */
function session(id, at, activityId, tags, flow) {
  return {
    id, userId: 'x', activityId, sessionId: id, kind: 'session', recordedAt: at.toISOString(), mode: 'regular', completedTrials: tags.length,
    data: { status: 'completed', synthetic: 'made-up local test data, not a real participant', units: tags.map((t, i) => ({ id: `t${i}:1`, tags: [t], measures: t === 'HIT' || t === 'COR' ? { rt_ms: 420 + ((i * 37) % 260) } : {}, attrs: { trialId: `t${i}` } })), raw: [], presented: [], settings: {}, eventLog: 'v1', ...(flow ? { flow } : {}) },
  };
}

/** Creates all accounts and the synthetic records. Throws if the database already has users. Returns what to print. */
export async function seedDev({ db, now = () => new Date() }) {
  const svc = createServices({ db, now });
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new Error('이 데이터베이스에는 이미 계정이 있어요.');
  const out = [];
  const admin = await svc.createAdmin(DEV_ACCOUNTS.admin);
  const as = async (code, mode) => ({ ...(await svc.userByCode(code)), mode }); // the account acting in one mode, like a real request
  const adminUser = await as(admin.code, 'admin');
  out.push({ role: '관리자', code: admin.code, ...DEV_ACCOUNTS.admin });
  const FICTIONAL = { kid1: { name: '가상 내담자 하나', birthDate: '2015-03-05' }, kid2: { name: '가상 내담자 둘', birthDate: '2014-11-20' }, kid4: { name: '가상 내담자 넷', birthDate: '2013-06-14' } }; // obviously made-up names, local development only
  const signUp = async (activationCode, key, extra = {}) => await svc.activate({ code: activationCode, loginId: DEV_ACCOUNTS[key].loginId, password: DEV_ACCOUNTS[key].password, ...extra });
  const expert = async (key, label) => {
    const made = await svc.createExpert(adminUser);
    await signUp(made.activationCode, key);
    out.push({ role: label, code: made.code, ...DEV_ACCOUNTS[key] });
    return await svc.userByCode(made.code);
  };
  const expert1 = await expert('expert1', '전문가 1');
  const expert2 = await expert('expert2', '전문가 2');
  // An expert in issuer mode issues each client code (the caregiver code comes with it); the issuing expert is the designer-owner and counselor of the client.
  // Some clients have signed up (so they have a name), some have not (only their activation codes exist): both kinds are useful for trying the 계정 발급 screen.
  const issue = async (issuer, key, label, { signedUp = true, caregiverKey = null } = {}) => {
    const r = await svc.issueClient(await as(issuer.code, 'issuer'));
    if (signedUp) await signUp(r.client.activationCode, key, FICTIONAL[key]);
    out.push({ role: label, code: r.client.code, ...(signedUp ? DEV_ACCOUNTS[key] : { loginId: '(가입 전)', password: '-', activationCode: r.client.activationCode }) });
    if (caregiverKey) await signUp(r.caregiver.activationCode, caregiverKey);
    out.push({ role: `  └ 보호자 (${label})`, code: r.caregiver.code, ...(caregiverKey ? DEV_ACCOUNTS[caregiverKey] : { loginId: '(가입 전)', password: '-', activationCode: r.caregiver.activationCode }) });
    return await svc.userByCode(r.client.code);
  };
  const kid1 = await issue(expert1, 'kid1', '내담자 1 (합성 기록 있음, 보호자 가입함)', { caregiverKey: 'cg1' });
  const kid2 = await issue(expert1, 'kid2', '내담자 2 (기록 없음)');
  await issue(expert1, 'kid3', '내담자 3 (가입 전, 이름 없음)', { signedUp: false });
  await issue(expert2, 'kid4', '내담자 4 (전문가 2의 내담자)');
  await issue(expert2, 'kid5', '내담자 5 (전문가 2, 가입 전)', { signedUp: false });
  await svc.link(adminUser, expert2.code, kid1.code); // an extra expert linked by the admin: expert 2 sees client 1 in counselor mode only

  // the existing example preset, exactly as it is, saved by the designer mode of expert 1 through the same service functions as the settings API, then made active
  const designer = await as(expert1.code, 'designer');
  const saved = await svc.createVersion(designer, 'DESIGNER', designer.id, { document: preset, note: '예시 프리셋 (개발용 시드)' });
  await svc.activateVersion(designer, 'DESIGNER', designer.id, saved.version);
  void kid2;

  // four finished days (3 activities each) + two older single sessions, all SYNTHETIC
  const base = now();
  let n = 0;
  const put = async (rec) => { const r = await svc.uploadRecord(await as(kid1.code, 'client'), { record: rec }); if (r.status !== 201) throw new Error(`기록 올리기 실패: ${rec.id}`); n += 1; };
  for (let back = 4; back >= 1; back -= 1) {
    const d = new Date(base.getTime() - back * 86400000); d.setHours(16, 0, 0, 0);
    const flowId = `SYN-DAY${back}`;
    const plan = ACTIVITIES.map(([activityId, name], i) => ({ order: i + 1, activityId, name, status: 'completed', sessionId: `SYN-${back}-${i + 1}` }));
    await put({ id: flowId, userId: 'x', activityId: 'daily_flow', sessionId: flowId, kind: 'flow', mode: 'regular', recordedAt: new Date(d.getTime() + 30 * 60000).toISOString(), data: { status: 'completed', startedAt: d.toISOString(), endedAt: new Date(d.getTime() + 30 * 60000).toISOString(), mode: 'regular', day: dayText(d), plan, preference: null, dailyEvaluation: null, resultsViewedAt: null, synthetic: 'made-up local test data' } });
    const good = 6 + (4 - back); // slowly "improving" made-up numbers
    const tags = (hit, bad) => [...Array(hit).fill('COR'), ...Array(bad).fill('OMI'), 'LAT'];
    await put(session(`SYN-${back}-1`, new Date(d.getTime() + 5 * 60000), 'cheongbaek_flags', tags(good, 3), { dailySessionId: flowId, order: 1 }));
    await put(session(`SYN-${back}-2`, new Date(d.getTime() + 12 * 60000), 'voice_reaction', [...Array(good).fill('HIT'), 'OMI', 'LAT', 'OMI'], { dailySessionId: flowId, order: 2 }));
    await put(session(`SYN-${back}-3`, new Date(d.getTime() + 20 * 60000), 'dictation', [...Array(good - 1).fill('COR'), 'OMI', 'WRG', 'ORD'], { dailySessionId: flowId, order: 3 }));
  }
  // one extra finished day with SYNTHETIC raw / presented events for the four activities that have special counselor views (see rawDay.js)
  // dated a fixed 5 days back (never today), so a participant with history still starts today clean
  const rawDayAt = new Date(base.getTime() - 5 * 86400000); rawDayAt.setHours(14, 0, 0, 0);
  for (const rec of syntheticRawDay(rawDayAt, dayText)) await put(rec);
  await put(session('SYN-OLD-1', new Date(base.getTime() - 7 * 86400000), 'song_word', ['HIT', 'HIT', 'OMI', 'HIT', 'OMI', 'HIT'], null));
  await put(session('SYN-OLD-2', new Date(base.getTime() - 6 * 86400000), 'song_word', ['HIT', 'OMI', 'OMI', 'HIT', 'HIT', 'HIT'], null));
  return { accounts: out, recordCount: n, settingsVersion: saved.version };
}
