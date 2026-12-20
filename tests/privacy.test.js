// Privacy scan (tools/checkPrivacy.mjs): the source is clean, and the scan FAILS on planted violations (so it cannot silently pass).
// The microphone may be used only for on-device speech recognition: no recording, no audio buffers / files, no upload, no cloud recognition.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { scanDirs, scanSource } from '../tools/checkPrivacy.mjs';

const rules = (file, text) => scanSource(file, text).map((f) => f.rule);

describe('the real source', () => {
  it('has no privacy problem', () => {
    expect(scanDirs(['src'])).toEqual([]);
  });
  it('the command line script exits 0 on src and 1 on a folder with a planted violation', () => {
    expect(execFileSync(process.execPath, ['tools/checkPrivacy.mjs', 'src']).toString()).toContain('nothing found');
    let code = 0;
    try { execFileSync(process.execPath, ['tools/checkPrivacy.mjs', 'tests/fixtures/privacy_planted'], { stdio: 'pipe' }); } catch (e) { code = e.status; }
    expect(code).toBe(1);
  });
});

describe('planted violations are found', () => {
  it('MediaRecorder anywhere', () => {
    expect(rules('src/ui/x.js', 'const r = new MediaRecorder(stream);')[0]).toMatch(/MediaRecorder/);
    expect(rules('src/speech/x.js', 'new MediaRecorder(s)')).toHaveLength(1);
  });
  it('getUserMedia outside src/speech (and the audio-input taps anywhere)', () => {
    expect(rules('src/ui/x.js', 'await navigator.mediaDevices.getUserMedia({ audio: true });')[0]).toMatch(/getUserMedia outside/);
    expect(rules('src/speech/x.js', 'await navigator.mediaDevices.getUserMedia({ audio: true });')).toEqual([]);
    for (const code of ['ctx.createMediaStreamSource(s)', 'ctx.createScriptProcessor(4096, 1, 1)', 'new AudioWorkletNode(ctx, "p")', 'ctx.createMediaStreamDestination()']) {
      expect(rules('src/speech/x.js', code).length, code).toBe(1);
    }
  });
  it('a Blob / File inside src/speech, or in any file that touches a microphone stream', () => {
    expect(rules('src/speech/x.js', 'const b = new Blob([chunk]);')[0]).toMatch(/Blob/);
    expect(rules('src/speech/x.js', 'const f = new File([chunk], "a.wav");')).toHaveLength(1);
    expect(rules('src/ui/x.js', 'const s = new MediaStream(); const b = new Blob([s]);').some((r) => /microphone stream/.test(r))).toBe(true);
    expect(rules('src/storage/browserFiles.js', 'const b = new Blob([text], { type: "application/json" });')).toEqual([]); // the JSON export is fine
  });
  it('network access inside src/speech (fetch / XHR / WebSocket / EventSource / sendBeacon)', () => {
    for (const code of ['fetch("https://x.example/upload")', 'new XMLHttpRequest()', 'new WebSocket("wss://x")', 'new EventSource("/e")', 'navigator.sendBeacon("/b", d)']) {
      expect(rules('src/speech/x.js', code).length, code).toBe(1);
    }
    expect(rules('src/audio/loader.js', 'const r = await fetch(url);')).toEqual([]); // audio FILE loading is src/audio's job
  });
  it('SpeechRecognition in a file that never mentions processLocally; processLocally set to something else', () => {
    expect(rules('src/ui/x.js', 'const R = window.SpeechRecognition; const r = new R(); r.start();')[0]).toMatch(/processLocally/);
    expect(rules('src/ui/x.js', 'new webkitSpeechRecognition()')[0]).toMatch(/processLocally/);
    expect(rules('src/speech/x.js', 'const R = window.SpeechRecognition; r.processLocally = true;')).toEqual([]);
    expect(rules('src/speech/x.js', 'const R = window.SpeechRecognition; r.processLocally = false;')[0]).toMatch(/other than true/);
    expect(rules('src/speech/x.js', 'const R = window.SpeechRecognition; r.processLocally = flag;')[0]).toMatch(/other than true/);
  });
  it('comments and string contents are ignored', () => {
    expect(rules('src/speech/x.js', '// never use MediaRecorder or fetch\n/* getUserMedia */ const msg = "MediaRecorder is forbidden";')).toEqual([]);
  });
});
