// Backup of the D1 database to a SQL file:  npm run d1:backup [-- --local]
// Calls `wrangler d1 export` (needs `wrangler login` for the real database). The file holds EVERYTHING (names, birth dates, records, password hashes): keep it private,
// outside the repository, and delete old copies. Default folder: ../audhat-backups next to the project (override: AUDHAT_BACKUP_DIR). Name: audhat-<date>-<time>.sql
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const db = process.env.AUDHAT_D1_NAME ?? 'audhat';
const dir = resolve(process.env.AUDHAT_BACKUP_DIR ?? '../audhat-backups');
mkdirSync(dir, { recursive: true });
const p = (n) => String(n).padStart(2, '0'); const d = new Date();
const file = join(dir, `${db}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.sql`);
const win = process.platform === 'win32';
const q = (s) => (win ? `"${s}"` : s); // paths with spaces on Windows (the command runs through cmd)
const args = ['wrangler', 'd1', 'export', db, process.argv.includes('--local') ? '--local' : '--remote', `--output=${q(file)}`];
const r = spawnSync(win ? 'npx.cmd' : 'npx', args, { stdio: 'inherit', shell: win });
if (r.status === 0 && existsSync(file)) console.log(`백업 파일: ${file} (${statSync(file).size} bytes)\n개인정보가 들어 있어요. 저장소 밖의 안전한 곳에 두고, 오래된 파일은 지우세요.`);
else { console.error('백업에 실패했어요(로그인했는지, 데이터베이스 이름이 맞는지 확인하세요).'); process.exit(r.status ?? 1); }
