// Builds ONE manifest per activity: public/audio/<activity>/manifest.web.json, listing every clip of that activity
// from BOTH sources (regular = legacy data/, demo = legacy demo_content/). Run copy_audio.mjs first.
//   node tools/audio/build_manifests.mjs
// Reproducible: the output depends only on the files in public/audio and the legacy metadata (which is only READ).
//
// Entry: { id, path, sha256, bytes, duration_ms, source, meta? }
//   path         relative to public/audio (e.g. "cheonggi_baekgi/cb_F1_F1.wav" or "demo/recall_answer/DEMO_S01.mp3")
//   duration_ms  from the legacy manifests when they have it, otherwise null (nothing is measured or installed)
//   source       "data" | "demo_content": for traceability ONLY. Loaders and activities must not branch on it.
//   meta         other legacy facts about the clip (text, voice, timing, ...), copied unchanged
// Ids: the legacy clip id, or the file name without extension when the legacy app finds clips by convention.
// Same id in both sources: same sha256 -> one entry (the regular file); different sha256 -> both kept, demo id gets "demo_".
// Manifest field `collisions` records those renamings; `unlisted_duplicates` records identical demo copies that were not listed.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_ACTIVITIES, DEMO_ACTIVITIES, LEGACY, PUBLIC_AUDIO, REPO_ROOT, sha256 } from './copy_audio.mjs';

export const MANIFEST_NAME = 'manifest.web.json';
export const MANIFEST_VERSION = 1;
// Which stimulus set these clips belong to. The current audio is provisional and will be replaced by a stimulus database.
// Change these two constants (and rerun this script) when the set changes.
export const STIMULUS_SET_VERSION = 'legacy-v0';
export const PROVISIONAL = true;
const readJson = (path) => JSON.parse(readFileSync(path, 'utf-8'));
const stem = (name) => name.slice(0, name.lastIndexOf('.'));
const base = (path) => path.split('/').pop();
const listFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile()).sort() : []);

/** { fileName -> { meta, duration_ms } } for one activity and source, from the legacy JSON files. */
function legacyInfo(activity, source) {
  const root = source === 'data' ? join(LEGACY, 'data', activity) : join(LEGACY, 'demo_content', activity);
  const info = {};
  const put = (file, meta, duration) => { info[file] = { meta, duration_ms: Number.isFinite(duration) ? duration : null }; };
  if (activity === 'cheonggi_baekgi') {
    const manifest = join(root, 'manifest.json');
    if (existsSync(manifest)) {
      for (const [dsl, item] of Object.entries(readJson(manifest).items)) {
        const { audio_file: file, sha256: _hash, duration_ms: duration, item_id: _id, ...rest } = item; // eslint-disable-line no-unused-vars
        put(file, { dsl, ...rest }, duration);
      }
    }
  } else if (activity === 'voice_reaction') {
    const manifest = join(root, 'manifest.json');
    if (existsSync(manifest)) {
      const doc = readJson(manifest);
      for (const u of doc.utterances) put(base(u.file), { script_id: u.script_id, index: u.index, voice: u.voice }, u.duration_ms);
      for (const l of doc.voice_lines) put(base(l.file), { kind: l.kind, voice: l.voice }, l.duration_ms);
    }
  } else if (source === 'demo_content') {
    const index = join(LEGACY, 'demo_content', 'speech_index.json'); // [{voice, text, file: "<activity>/audio/<name>"}]
    if (existsSync(index)) {
      for (const item of readJson(index)) {
        if (item.file.startsWith(`${activity}/audio/`)) put(base(item.file), { text: item.text, voice: item.voice }, null);
      }
    }
  } else {
    const clips = join(root, 'audio', 'clips.json'); // text + voice per clip id
    if (existsSync(clips)) for (const [id, meta] of Object.entries(readJson(clips))) put(`${id}.mp3`, meta, null);
  }
  return info;
}

/**
 * Clips made by tools/audio/generate_tts.py (edge-tts): { fileName -> { meta, duration_ms } } for one folder, from tools/audio/ttsGenerated.json.
 * The measured duration is kept (the legacy clips have none). These clips are as PROVISIONAL as the rest (the manifest says so).
 */
function generatedInfo(activity) {
  const sidecar = join(REPO_ROOT, 'tools', 'audio', 'ttsGenerated.json');
  const info = {};
  if (!existsSync(sidecar)) return info;
  for (const entry of Object.values(readJson(sidecar))) {
    if (entry.folder === activity) info[entry.file] = { meta: { text: entry.text, voice: entry.voice, generated: 'edge-tts', ...entry.meta }, duration_ms: entry.duration_ms };
  }
  return info;
}

/** Song packs (demo): one entry per pack folder, id = pack_id, metadata from meta.json + timing.json. */
function songEntries() {
  const root = join(LEGACY, 'demo_content', 'song_word');
  const entries = [];
  if (!existsSync(root)) return entries;
  for (const pack of readdirSync(root).sort()) {
    const dir = join(root, pack);
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, 'meta.json'))) continue;
    const { pack_id: packId, audio_file: file, timing_file: timingFile, duration_ms: duration, ...meta } = readJson(join(dir, 'meta.json'));
    if (timingFile && existsSync(join(dir, timingFile))) {
      const timing = readJson(join(dir, timingFile));
      meta.target_onsets_ms = Array.isArray(timing) ? timing : timing.target_onsets_ms;
    }
    entries.push({ fileRel: `demo/song_word/${pack}/${file}`, id: packId, source: 'demo_content', duration_ms: duration ?? null, meta });
  }
  return entries;
}

/** Entries found on disk for one activity and source (before collision handling). */
function scan(activity, source) {
  if (activity === 'song_word') return source === 'demo_content' ? songEntries() : [];
  const dir = source === 'data' ? join(PUBLIC_AUDIO, activity) : join(PUBLIC_AUDIO, 'demo', activity);
  const info = { ...legacyInfo(activity, source), ...(source === 'data' ? generatedInfo(activity) : {}) };
  return listFiles(dir).filter((f) => f !== MANIFEST_NAME).map((file) => ({
    fileRel: source === 'data' ? `${activity}/${file}` : `demo/${activity}/${file}`,
    id: stem(file),
    source,
    duration_ms: info[file]?.duration_ms ?? null,
    meta: info[file]?.meta,
  }));
}

export function buildManifest(activity) {
  const clips = [];
  const collisions = [];
  const unlistedDuplicates = [];
  const byId = new Map();
  for (const source of ['data', 'demo_content']) {
    for (const found of scan(activity, source)) {
      const abs = join(PUBLIC_AUDIO, found.fileRel);
      const entry = { id: found.id, path: found.fileRel, sha256: sha256(abs), bytes: statSync(abs).size, duration_ms: found.duration_ms, source };
      if (found.meta !== undefined) entry.meta = found.meta;
      const earlier = byId.get(entry.id);
      if (earlier) {
        if (earlier.sha256 === entry.sha256) { unlistedDuplicates.push({ id: entry.id, path: entry.path, sameAs: earlier.path }); continue; }
        collisions.push({ id: entry.id, kept: earlier.path, renamedTo: `demo_${entry.id}`, path: entry.path });
        entry.id = `demo_${entry.id}`;
      }
      byId.set(entry.id, entry);
      clips.push(entry);
    }
  }
  return { manifestVersion: MANIFEST_VERSION, stimulusSetVersion: STIMULUS_SET_VERSION, provisional: PROVISIONAL, activityId: activity, clips, collisions, unlisted_duplicates: unlistedDuplicates };
}

// 'flow' = the clips of the daily flow (guide, block reward, activity end, song cue), all generated by edge-tts
export const MANIFEST_ACTIVITIES = [...new Set([...DATA_ACTIVITIES, ...DEMO_ACTIVITIES, 'song_word', 'flow'])].sort();

export function writeAllManifests() {
  const results = [];
  for (const activity of MANIFEST_ACTIVITIES) {
    const manifest = buildManifest(activity);
    const out = join(PUBLIC_AUDIO, activity, MANIFEST_NAME);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
    results.push({ activity, manifest });
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const { activity, manifest } of writeAllManifests()) {
    const bytes = manifest.clips.reduce((n, c) => n + c.bytes, 0);
    console.log(`${activity}: ${manifest.clips.length} clips, ${(bytes / 1024 / 1024).toFixed(2)} MB, collisions ${manifest.collisions.length}, unlisted duplicates ${manifest.unlisted_duplicates.length}`);
    for (const c of manifest.collisions) console.log(`  collision: ${c.id} (kept ${c.kept}) -> demo copy listed as ${c.renamedTo}`);
    for (const d of manifest.unlisted_duplicates) console.log(`  identical copy not listed: ${d.path} (same as ${d.sameAs})`);
  }
}
