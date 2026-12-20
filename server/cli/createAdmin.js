// First admin (or an admin password reset): node dist-server/createAdmin.js
// loginId from AUDHAT_ADMIN_LOGIN_ID (or asked), password from AUDHAT_ADMIN_PASSWORD (or asked, hidden). No default credentials exist anywhere.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { openDb } from '../db.js';
import { createServices } from '../services.js';

const ask = (q, hidden = false) => new Promise((done) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) { rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; }
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); done(a); });
});
const dbPath = resolve(process.env.AUDHAT_DB_PATH ?? 'server/data/audhat.sqlite');
mkdirSync(dirname(dbPath), { recursive: true });
const loginId = process.env.AUDHAT_ADMIN_LOGIN_ID ?? await ask('관리자 아이디: ');
const password = process.env.AUDHAT_ADMIN_PASSWORD ?? await ask('비밀번호(8자 이상): ', true);
try {
  const r = await createServices({ db: openDb(dbPath) }).createAdmin({ loginId, password });
  console.log(r.created ? `관리자 계정을 만들었어요: ${r.code}` : `관리자 비밀번호를 바꿨어요: ${r.code}`);
} catch (e) { console.error(`만들 수 없어요: ${e.message}`); process.exit(1); }
