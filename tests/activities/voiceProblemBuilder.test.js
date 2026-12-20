import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildProblem, parseScript } from '../../src/activities/voiceReaction/problemBuilder.js';

const baseline = JSON.parse(readFileSync('tests/fixtures/python_voice_problem_baseline.json', 'utf-8'));
const settings = JSON.parse(readFileSync('src/stimuli/legacy/voice_reaction.settings.json', 'utf-8'));
const scripts = {
  regular: JSON.parse(readFileSync('src/stimuli/legacy/voice_scripts.regular.json', 'utf-8')).scripts,
  demo: JSON.parse(readFileSync('src/stimuli/legacy/voice_scripts.demo.json', 'utf-8')).scripts,
};
const manifest = JSON.parse(readFileSync('public/audio/voice_reaction/manifest.web.json', 'utf-8'));
const byKey = new Map(manifest.clips.filter((c) => c.meta?.script_id).map((c) => [`${c.meta.script_id}|${c.meta.index}|${c.meta.voice}`, c]));
const lookup = (scriptId, index, voice) => {
  const c = byKey.get(`${scriptId}|${index}|${voice}`);
  if (!c) throw new Error('no clip');
  return { clipId: c.id, durationMs: c.duration_ms, file: c.path.split('/').pop() };
};

describe('problem builder parity with the Python builder', () => {
  it('has the expected number of Python problems', () => expect(baseline.problems.length).toBe(48));
  for (const py of baseline.problems) {
    it(`${py.set} ${py.script_id} seed ${py.seed}`, () => {
      const p = buildProblem(py.script_id, parseScript(scripts[py.set][py.script_id]), lookup, py.seed, settings.voicePool);
      expect(p.referenceSpeaker).toBe(py.reference_speaker);
      expect(p.speakerVoiceMap).toEqual(py.speaker_voice_map);
      expect([p.n, p.m]).toEqual([py.n, py.m]);
      expect(p.utterances.map((u) => ({
        index: u.index, speaker: u.scriptSpeaker, voice: u.voice, is_reference: u.isReference, is_first: u.isFirst,
        is_transition: u.isTransition, correct_key: u.correctAnswer === null ? null : (u.correctAnswer === 'O' ? 'F' : 'J'),
        duration_ms: u.durationMs,
      }))).toEqual(py.utterances.map(({ file, ...rest }) => rest));
      expect(p.utterances.map((u) => lookup(py.script_id, u.index, u.voice).file)).toEqual(py.utterances.map((u) => u.file));
    });
  }
  it('the first utterance is never a transition', () => {
    expect(parseScript([['A', 'x'], ['B', 'y'], ['B', 'z']]).map((u) => u.isTransition)).toEqual([false, true, false]);
  });
});
