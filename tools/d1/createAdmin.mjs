// First admin on Cloudflare D1:  npm run d1:create-admin [-- --reset] [-- --run] [-- --local]
// Asks for the login id and the password (hidden; nothing on the command line, nothing in the shell history). Writes a SQL file that contains only the password HASH.
//   default : prints the wrangler command to run, you delete the file afterwards
//   --run   : runs `wrangler d1 execute <db> --remote --file=...` for you and deletes the file (needs `wrangler login` first)
//   --local : same, against the local D1 emulator state instead of the real database
//   --reset : new password for an existing admin instead of a new account
// The password is hashed with the same cost the Worker uses (AUDHAT_SCRYPT_N from wrangler.toml [vars] or the environment).
//   --config <wrangler toml> : use that file's database_name and AUDHAT_SCRYPT_N (demo: --config wrangler.demo.toml)
//   --allow-production : required to touch the production database "audhat" (the default when no --config is given)
// Env: AUDHAT_D1_NAME (only without --config; default "audhat"), AUDHAT_ADMIN_LOGIN_ID / AUDHAT_ADMIN_PASSWORD (optional, for scripts; the password is never printed).
import { writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { buildAdminSql } from './adminSql.js';
import { resolveTarget } from './target.js';

const ask = (q, hidden = false) => new Promise((done) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); done(a); });
});
const flags = new Set(process.argv.slice(2));
let target;
try { target = resolveTarget({ argv: process.argv.slice(2), env: process.env, readFile: (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null) }); } catch (e) { console.error(e.message); process.exit(1); }
const { dbName, configArgs, scryptEnv } = target;
const loginId = process.env.AUDHAT_ADMIN_LOGIN_ID ?? await ask('관리자 아이디: ');
const password = process.env.AUDHAT_ADMIN_PASSWORD ?? await ask('비밀번호(8자 이상): ', true);
let sql;
try { sql = await buildAdminSql({ loginId, password, mode: flags.has('--reset') ? 'reset' : 'create', scryptEnv }); } catch (e) { console.error(`만들 수 없어요: ${e.message}`); process.exit(1); }
const file = join(tmpdir(), `audhat-admin-${Date.now()}.sql`);
writeFileSync(file, sql, { mode: 0o600 });
const cmd = ['wrangler', 'd1', 'execute', dbName, ...configArgs, flags.has('--local') ? '--local' : '--remote', `--file=${file}`];
if (!flags.has('--run') && !flags.has('--local')) {
  console.log(`SQL 파일을 만들었어요(비밀번호가 아니라 해시만 들어 있어요):\n  ${file}\n아래 명령으로 한 번만 실행하고, 끝나면 파일을 지우세요:\n  npx ${cmd.join(' ')}\n  del "${file}"`);
} else {
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', cmd, { stdio: 'inherit', shell: process.platform === 'win32' });
  rmSync(file, { force: true });
  console.log(r.status === 0 ? '끝났어요. SQL 파일은 지웠어요.' : '실행에 실패했어요. SQL 파일은 지웠어요(다시 시도하면 새로 만들어요).');
  process.exit(r.status ?? 1);
}
