// DEV ONLY command: npm run server:seed-dev  (add -- --reset to delete and recreate the dev database)
// Works on ONE fixed file: server/data/dev.sqlite. It never takes a path, refuses NODE_ENV=production, and refuses a database that already has accounts.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openDb } from '../../server/db.js';
import { seedDev } from './seedData.js';

if (process.env.NODE_ENV === 'production') { console.error('NODE_ENV=production 에서는 실행하지 않아요.'); process.exit(1); }
const DEV_DB = resolve('server/data/dev.sqlite');
const reset = process.argv.includes('--reset');
mkdirSync(dirname(DEV_DB), { recursive: true });
if (reset) for (const suffix of ['', '-wal', '-shm']) { try { rmSync(`${DEV_DB}${suffix}`, { force: true }); } catch (e) { console.error(`지울 수 없어요: ${e.message}`); process.exit(1); } }
const fresh = !existsSync(DEV_DB);
const db = openDb(DEV_DB);
let result;
try { result = await seedDev({ db }); } catch (e) {
  db.close();
  console.error(`${e.message}${fresh ? '' : ' 다시 만들려면 --reset 을 붙이세요: npm.cmd run server:seed-dev -- --reset'}`);
  process.exit(1);
}
db.close();
console.log(`개발용 데이터베이스를 만들었어요: ${DEV_DB}`);
console.log(`합성 기록 ${result.recordCount}개(내담자 1), 전문가 E-0001의 설정 버전 ${result.settingsVersion}(예시 프리셋)을 저장하고 사용 중으로 지정했어요. 아래 계정은 이 컴퓨터에서만 쓰는 연습용이에요.\n`);
for (const a of result.accounts) console.log(`${a.role.padEnd(26)} ${a.code.padEnd(8)} 아이디: ${a.loginId}   비밀번호: ${a.password}${a.activationCode ? `   활성화 코드: ${a.activationCode}` : ''}`);
console.log('\n서버 시작: npm.cmd run server:start-dev   →   브라우저에서 http://localhost:3000/ 을 여세요.');
