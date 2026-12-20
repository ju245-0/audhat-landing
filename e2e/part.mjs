// helper: run named scenario groups one after another in separate processes (so a crash in one does not stop the others)
import { spawnSync } from 'node:child_process';
for (const g of process.argv.slice(2)) { console.log(`>>> ${g}`); spawnSync('node', ['e2e/run.mjs', g], { stdio: 'inherit' }); }
