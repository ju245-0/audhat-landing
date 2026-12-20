// Checks the real files under public/audio against their manifests (built by tools/audio/*.mjs).
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NEVER_COPY_NAMES, planCopies } from '../../tools/audio/copy_audio.mjs';
import { MANIFEST_ACTIVITIES, MANIFEST_NAME } from '../../tools/audio/build_manifests.mjs';

const AUDIO_ROOT = 'public/audio';
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i;
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const rel = (p) => p.replace(/\\/g, '/').replace(`${AUDIO_ROOT}/`, '');
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

const manifests = Object.fromEntries(MANIFEST_ACTIVITIES.map((a) => [a, JSON.parse(readFileSync(join(AUDIO_ROOT, a, MANIFEST_NAME), 'utf-8'))]));
const allEntries = Object.entries(manifests).flatMap(([activity, m]) => m.clips.map((clip) => ({ activity, clip })));
const audioFiles = walk(AUDIO_ROOT).filter((f) => AUDIO_EXT.test(f));

describe('web audio assets', () => {
  it('there is a manifest for every activity and it names its activity', () => {
    expect(MANIFEST_ACTIVITIES).toEqual(['cheongbaek_flags', 'cheonggi_baekgi', 'dictation', 'flow', 'listening_in_noise', 'recall_answer', 'shape_direction_switch', 'song_word', 'voice_reaction']);
    for (const [activity, m] of Object.entries(manifests)) {
      expect(m.activityId).toBe(activity);
      expect(m.manifestVersion).toBe(1);
      expect(m.clips.length, activity).toBeGreaterThan(0);
    }
  });

  it('every manifest is marked provisional with stimulusSetVersion "legacy-v0", and one activity set shares one version', () => {
    for (const [activity, m] of Object.entries(manifests)) {
      expect(m.stimulusSetVersion, activity).toBe('legacy-v0');
      expect(m.provisional, activity).toBe(true);
    }
    expect(new Set(Object.values(manifests).map((m) => m.stimulusSetVersion)).size).toBe(1);
  });

  it('every manifest entry points to an existing file, with matching size and sha256', () => {
    for (const { activity, clip } of allEntries) {
      const file = join(AUDIO_ROOT, clip.path);
      expect(existsSync(file), `${activity}/${clip.id}: ${clip.path}`).toBe(true);
      expect(statSync(file).size, clip.path).toBe(clip.bytes);
      expect(sha(file), clip.path).toBe(clip.sha256);
    }
  });

  it('entry fields: id, path (relative, no ..), sha256, duration_ms (number or null), source (data | demo_content)', () => {
    for (const { clip } of allEntries) {
      expect(typeof clip.id).toBe('string');
      expect(clip.path).not.toMatch(/(^\/|\.\.|\\|:)/);
      expect(clip.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(clip.duration_ms === null || (Number.isFinite(clip.duration_ms) && clip.duration_ms > 0)).toBe(true);
      expect(['data', 'demo_content']).toContain(clip.source);
    }
  });

  it('source matches the location: demo_content clips are under demo/, data clips are not', () => {
    for (const { clip } of allEntries) expect(clip.path.startsWith('demo/'), clip.path).toBe(clip.source === 'demo_content');
  });

  it('no duplicate clip ids within an activity, and no two entries share a file', () => {
    for (const [activity, m] of Object.entries(manifests)) {
      const ids = m.clips.map((c) => c.id);
      expect(new Set(ids).size, activity).toBe(ids.length);
      const paths = m.clips.map((c) => c.path);
      expect(new Set(paths).size, activity).toBe(paths.length);
    }
  });

  it('every collision is recorded: a demo clip renamed with "demo_" really has different content from the clip it collided with', () => {
    for (const [activity, m] of Object.entries(manifests)) {
      for (const c of m.collisions) {
        const kept = m.clips.find((x) => x.path === c.kept);
        const renamed = m.clips.find((x) => x.id === c.renamedTo);
        expect(kept?.id, `${activity}/${c.id}`).toBe(c.id);
        expect(renamed?.path).toBe(c.path);
        expect(renamed.sha256).not.toBe(kept.sha256);
      }
    }
  });

  it('there is no 0-byte audio under public/ (or anywhere in the web repo outside legacy_python)', () => {
    for (const file of walk('public').filter((f) => AUDIO_EXT.test(f))) expect(statSync(file).size, file).toBeGreaterThan(0);
  });

  it('the do-not-copy items are absent: dev_rabbit_play, dev_placeholder, samples_audio, cheonggi_new_names', () => {
    const everything = walk('public').map((f) => f.replace(/\\/g, '/'));
    for (const name of NEVER_COPY_NAMES) expect(everything.filter((f) => f.includes(name)), name).toEqual([]);
    expect(JSON.stringify(manifests)).not.toMatch(/dev_rabbit_play|dev_placeholder|samples_audio/);
  });

  it('nothing from dev_rabbit_play exists anywhere in the web repo outside legacy_python/', () => {
    const skip = new Set(['node_modules', '.git', 'legacy_python', '.venv-v2', 'dist', '.vitest']);
    const hits = [];
    const scan = (dir) => {
      for (const f of readdirSync(dir)) {
        if (skip.has(f)) continue;
        const p = join(dir, f);
        if (/rabbit/i.test(f)) hits.push(p);
        if (statSync(p).isDirectory()) scan(p);
      }
    };
    scan('.');
    expect(hits).toEqual([]);
  });

  it('the "missing" list is exactly the two known 0-byte legacy files', () => {
    const { missing } = planCopies();
    expect(missing.map((m) => m.legacyPath).sort()).toEqual([
      'data/listening_in_noise/audio/pass_87557b6fe63c.mp3',
      'data/shape_direction_switch/audio/sds_stim_square_up.mp3',
    ]);
  });

  it('every audio file under public/audio is listed in a manifest (unlisted files are only reported, never an error)', () => {
    const listed = new Set(allEntries.map(({ clip }) => clip.path));
    const unlisted = audioFiles.map(rel).filter((p) => !listed.has(p));
    // report, not failure: identical demo copies are allowed to be unlisted (kept as one entry)
    const expectedUnlisted = new Set(Object.values(manifests).flatMap((m) => m.unlisted_duplicates.map((d) => d.path)));
    expect(unlisted.filter((p) => !expectedUnlisted.has(p))).toEqual([]);
    console.info(`unlisted audio files: ${unlisted.length}${unlisted.length ? ` -> ${unlisted.join(', ')}` : ''}`);
  });

  it('the copied files are byte-identical to the legacy originals (nothing was changed on the way)', () => {
    const { jobs } = planCopies();
    expect(jobs.length).toBeGreaterThan(500);
    for (const job of jobs) expect(sha(job.to), job.legacyPath).toBe(sha(job.from));
  });

  it('manifests are in sync with the files: rebuilding them would not change anything (run the tools if this fails)', async () => {
    const { buildManifest } = await import('../../tools/audio/build_manifests.mjs');
    for (const activity of MANIFEST_ACTIVITIES) expect(buildManifest(activity), activity).toEqual(manifests[activity]);
  });
});
