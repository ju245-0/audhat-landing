// Copies the web app's audio from legacy_python/ into public/audio/ (regular) and public/audio/demo/ (demo).
//   node tools/audio/copy_audio.mjs
// Reproducible and idempotent: a file that already exists with the same sha256 is skipped. No network.
// legacy_python/ is only READ. Copied bytes are never changed.
//
// Layout
//   legacy data/<activity>/audio/*                  -> public/audio/<activity>/*
//   legacy demo_content/<activity>/audio/*          -> public/audio/demo/<activity>/*
//   legacy demo_content/song_word/<pack>/*.mp3      -> public/audio/demo/song_word/<pack>/*.mp3
//
// NEVER copied (user decisions):
//   content/samples_audio (+ cheonggi_new_names), every dev_placeholder, audio_packs/song_word/dev_rabbit_play,
//   .venv-v2 test wavs, and 0-byte files (reported as "missing").
// [ASSUMPTION] song packs keep their folder (demo/song_word/<pack_id>/<original file name>) because pack folders are the legacy structure.
// [ASSUMPTION] regular audio_packs/song_word has nothing else to copy once dev_rabbit_play and dev_placeholder are excluded.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LEGACY = join(REPO_ROOT, 'legacy_python');
export const PUBLIC_AUDIO = join(REPO_ROOT, 'public', 'audio');
export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus'];

/** Activities whose regular clips live in legacy data/<activity>/audio. */
export const DATA_ACTIVITIES = ['cheonggi_baekgi', 'voice_reaction', 'listening_in_noise', 'cheongbaek_flags', 'shape_direction_switch'];
/** Activities whose demo clips live in legacy demo_content/<activity>/audio. */
export const DEMO_ACTIVITIES = ['cheonggi_baekgi', 'voice_reaction', 'recall_answer', 'dictation'];
/** Folder or pack names that must never be copied, wherever they are found. */
export const NEVER_COPY_NAMES = ['dev_rabbit_play', 'dev_placeholder', 'samples_audio', 'cheonggi_new_names'];

export const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const isAudio = (name) => AUDIO_EXTENSIONS.includes(name.slice(name.lastIndexOf('.')).toLowerCase());
const posix = (p) => p.split('\\').join('/');

/** Plain list of the copy jobs: { from, to, legacyPath } for every audio file that is allowed (and non-empty). */
export function planCopies() {
  const jobs = [];
  const missing = [];
  const add = (fromAbs, toAbs) => {
    const legacyPath = posix(relative(LEGACY, fromAbs));
    if (legacyPath.split('/').some((part) => NEVER_COPY_NAMES.includes(part))) return;
    if (statSync(fromAbs).size === 0) { missing.push({ legacyPath, reason: '0-byte file (not copied, not regenerated)' }); return; }
    jobs.push({ from: fromAbs, to: toAbs, legacyPath });
  };
  const listAudio = (dir) => (existsSync(dir) ? readdirSync(dir).filter(isAudio).sort() : []);

  for (const activity of DATA_ACTIVITIES) {
    const dir = join(LEGACY, 'data', activity, 'audio');
    for (const name of listAudio(dir)) add(join(dir, name), join(PUBLIC_AUDIO, activity, name));
  }
  for (const activity of DEMO_ACTIVITIES) {
    const dir = join(LEGACY, 'demo_content', activity, 'audio');
    for (const name of listAudio(dir)) add(join(dir, name), join(PUBLIC_AUDIO, 'demo', activity, name));
  }
  const songRoot = join(LEGACY, 'demo_content', 'song_word');
  if (existsSync(songRoot)) {
    for (const pack of readdirSync(songRoot).sort()) {
      const dir = join(songRoot, pack);
      if (!statSync(dir).isDirectory()) continue;
      for (const name of listAudio(dir)) add(join(dir, name), join(PUBLIC_AUDIO, 'demo', 'song_word', pack, name));
    }
  }
  return { jobs, missing };
}

/** Copy every planned file that is not already present with identical bytes. Returns the counts. */
export function copyAll() {
  const { jobs, missing } = planCopies();
  const result = { copied: 0, bytes: 0, skipped: 0, updated: 0, missing, files: jobs.length };
  for (const job of jobs) {
    const size = statSync(job.from).size;
    if (existsSync(job.to)) {
      if (sha256(job.to) === sha256(job.from)) { result.skipped += 1; continue; }
      result.updated += 1; // same name, different bytes: legacy is the source of truth
    }
    mkdirSync(dirname(job.to), { recursive: true });
    copyFileSync(job.from, job.to);
    result.copied += 1;
    result.bytes += size;
  }
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = copyAll();
  console.log(`audio files to place: ${r.files}`);
  console.log(`copied: ${r.copied} (${(r.bytes / 1024 / 1024).toFixed(2)} MB), of which replaced because bytes differed: ${r.updated}`);
  console.log(`skipped (identical sha256): ${r.skipped}`);
  console.log(`missing: ${r.missing.length}`);
  for (const m of r.missing) console.log(`  - ${m.legacyPath}: ${m.reason}`);
}
