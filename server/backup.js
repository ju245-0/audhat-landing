// Consistent copy of the SQLite database while the server is running. Uses SQLite's online backup (node:sqlite `backup`) when this Node has it,
// otherwise `VACUUM INTO`. Both read a consistent snapshot without stopping the server. A backup file is never overwritten.
import * as sqlite from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', 'Z'); // 20261208-093015-123Z

/** First file name `audhat-<UTC time>[-n].sqlite` that does not exist yet in dir. */
export function freshBackupPath(dir, now = new Date()) {
  const base = `audhat-${stamp(now)}`;
  let target = join(dir, `${base}.sqlite`);
  for (let n = 1; existsSync(target) || existsSync(`${target}.partial`); n += 1) target = join(dir, `${base}-${n}.sqlite`);
  return target;
}

/**
 * Copy `dbPath` into `dir`. Returns { path, method }. `method` = 'backup-api' | 'vacuum-into'. `useApi: false` forces VACUUM INTO (tests).
 * The copy is written under a temporary name, checked with PRAGMA integrity_check and only then renamed to the final name.
 */
export async function backupDatabase({ dbPath, dir, now = new Date(), useApi = typeof sqlite.backup === 'function' }) {
  const source = resolve(dbPath);
  if (!existsSync(source)) throw new Error(`데이터베이스 파일이 없어요 / database file not found: ${source}`);
  if (!dir) throw new Error('백업을 둘 폴더가 필요해요 (인자 또는 AUDHAT_BACKUP_DIR) / a target directory is required (argument or AUDHAT_BACKUP_DIR)');
  const targetDir = resolve(dir);
  mkdirSync(targetDir, { recursive: true });
  const final = freshBackupPath(targetDir, now);
  const temp = `${final}.partial`;
  const db = new sqlite.DatabaseSync(source); // no schema, no migrations: this only reads
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    let method;
    if (useApi) { await sqlite.backup(db, temp); method = 'backup-api'; } else { db.exec(`VACUUM INTO '${temp.replace(/'/g, "''")}'`); method = 'vacuum-into'; }
    const copy = new sqlite.DatabaseSync(temp);
    try {
      copy.exec('PRAGMA journal_mode = DELETE'); // the copy is ONE self-contained file (no -wal / -shm to carry along); openDb switches it back to WAL
      const check = copy.prepare('PRAGMA integrity_check').get();
      if (Object.values(check)[0] !== 'ok') throw new Error('백업 파일 검사에 실패했어요 / the backup failed its integrity check');
    } finally { copy.close(); }
    if (existsSync(final)) throw new Error('같은 이름의 백업이 이미 있어요 / a backup with this name already exists');
    renameSync(temp, final);
    try { chmodSync(final, 0o600); } catch { /* not supported everywhere */ }
    return { path: final, method };
  } catch (e) {
    for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) { try { rmSync(f, { force: true }); } catch { /* ignore */ } }
    throw e;
  } finally { db.close(); }
}
