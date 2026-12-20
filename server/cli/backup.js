// Backup the database: node dist-server/backup.js [target folder]     (or AUDHAT_BACKUP_DIR; the database is AUDHAT_DB_PATH). Safe while the server runs.
import { backupDatabase } from '../backup.js';

const dbPath = process.env.AUDHAT_DB_PATH ?? 'server/data/audhat.sqlite';
const dir = process.argv[2] ?? process.env.AUDHAT_BACKUP_DIR;
try {
  const r = await backupDatabase({ dbPath, dir });
  console.log(r.path);
  console.error(`백업을 만들었어요 (${r.method}). 복원하는 방법은 docs/deploy.md를 보세요.`);
} catch (e) { console.error(`백업하지 못했어요: ${e.message}`); process.exit(1); }
