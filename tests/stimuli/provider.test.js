import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { AUDIO_FOLDERS, createStimulusProvider, isEntryAvailable } from '../../src/stimuli/provider.js';

const voices = ['V1', 'V2', 'V3'];
const scripts = { s1: [['A', 'x'], ['B', 'y'], ['B', 'z']], s2: [['A', 'x'], ['B', 'y']] };
const settings = { voicePool: voices, gapMs: 500 };
const clip = (id, meta, extra = {}) => ({ id, path: `voice_reaction/${id}.mp3`, sha256: null, bytes: null, duration_ms: 1000, source: 'data', meta, ...extra });
const fullSet = (sid, n) => voices.flatMap((v) => Array.from({ length: n }, (_, i) => clip(`${sid}_${i}_${v}`, { script_id: sid, index: i, voice: v })));
const stubLoader = (clips) => ({
  loadManifest: vi.fn(async (folder) => ({ manifestVersion: 1, stimulusSetVersion: 'test-v1', provisional: true, activityId: folder, clips })),
  loadClip: vi.fn(async (folder, id) => ({ id, buffer: {}, folder })),
});

describe('stimulus provider', () => {
  it('maps activity ids to audio folders (instruction_key -> cheonggi_baekgi) and never renames folders', async () => {
    expect(AUDIO_FOLDERS.instruction_key).toBe('cheonggi_baekgi');
    const loader = stubLoader([clip('c1', {})]);
    const p = createStimulusProvider({ loader, scripts, settings });
    await p.stimulusSetVersion('instruction_key');
    expect(loader.loadManifest).toHaveBeenCalledWith('cheonggi_baekgi');
    await expect(p.stimulusSetVersion('nope')).rejects.toThrow(TypeError);
  });

  it('reports the stimulus set version and the provisional flag', async () => {
    const p = createStimulusProvider({ loader: stubLoader([]), scripts, settings });
    expect(await p.stimulusSetVersion('voice_reaction')).toBe('test-v1');
    expect(await p.isProvisional('voice_reaction')).toBe(true);
  });

  it('loadClip goes through the loader with the folder name', async () => {
    const loader = stubLoader([clip('c1', {})]);
    const p = createStimulusProvider({ loader, scripts, settings });
    expect((await p.loadClip('instruction_key', 'c1')).folder).toBe('cheonggi_baekgi');
  });

  it('voiceReaction(): finds clips by (script, index, voice) and only offers scripts with a complete clip set', async () => {
    const clips = [...fullSet('s1', 3), ...fullSet('s2', 2).slice(1)]; // s2 is missing one clip
    const m = await createStimulusProvider({ loader: stubLoader(clips), scripts, settings }).voiceReaction();
    expect(m.scriptIds).toEqual(['s1']);
    expect(m.lookupClip('s1', 2, 'V2')).toEqual({ clipId: 's1_2_V2', durationMs: 1000, sha256: null });
    expect(() => m.lookupClip('s1', 9, 'V2')).toThrow(RangeError);
  });

  it('voiceReaction(): voice lines (guide / cue) per voice', async () => {
    const clips = [...fullSet('s1', 3), clip('guide_V1', { kind: 'guide', voice: 'V1' }), clip('cue_V1', { kind: 'cue', voice: 'V1' })];
    const m = await createStimulusProvider({ loader: stubLoader(clips), scripts, settings }).voiceReaction();
    expect(m.voiceLine('guide', 'V1').clipId).toBe('guide_V1');
    expect(() => m.voiceLine('cue', 'V2')).toThrow(RangeError);
  });

  it('demo-only hook is a no-op today and filters demo-only entries outside demo mode once they exist', async () => {
    const plain = clip('c1', {});
    const only = clip('c2', {}, { demoOnly: true });
    expect(isEntryAvailable(plain, 'regular')).toBe(true);
    expect(isEntryAvailable(only, 'regular')).toBe(false);
    expect(isEntryAvailable(only, 'demo')).toBe(true);
    const regular = createStimulusProvider({ loader: stubLoader([plain, only]), mode: 'regular', scripts, settings });
    const demo = createStimulusProvider({ loader: stubLoader([plain, only]), mode: 'demo', scripts, settings });
    expect((await regular.listClips('voice_reaction')).map((c) => c.id)).toEqual(['c1']);
    expect((await demo.listClips('voice_reaction')).map((c) => c.id)).toEqual(['c1', 'c2']);
    await expect(regular.loadClip('voice_reaction', 'c2')).rejects.toThrow(RangeError);
  });

  it('today regular and demo see the same pool (no entry is demo-only)', async () => {
    const clips = fullSet('s1', 3);
    const a = await createStimulusProvider({ loader: stubLoader(clips), mode: 'regular', scripts, settings }).listClips('voice_reaction');
    const b = await createStimulusProvider({ loader: stubLoader(clips), mode: 'demo', scripts, settings }).listClips('voice_reaction');
    expect(a).toEqual(b);
  });

  it('the real ported scripts are all usable with the real manifest data (6 older + 26 demo2 scripts)', async () => {
    const doc = JSON.parse(readFileSync('public/audio/voice_reaction/manifest.web.json', 'utf-8'));
    const m = await createStimulusProvider({ loader: stubLoader(doc.clips) }).voiceReaction();
    expect(m.scriptIds).toEqual(['demo_001', 'demo_002', 'demo_003', 'demo_004', ...Array.from({ length: 26 }, (_, i) => `demo_v${String(i + 1).padStart(2, '0')}`), 'proto_001', 'proto_002']);
  });
});
