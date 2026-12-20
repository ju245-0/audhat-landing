// Static privacy scan (Step 7). The microphone may be used ONLY for on-device speech recognition; participant audio is never recorded,
// buffered, saved, exported or sent. This script fails (exit code 1) when the source contains:
//   1. MediaRecorder, anywhere
//   2. getUserMedia (or webkitGetUserMedia / enumerateDevices-based capture) outside src/speech
//   3. an audio-input tap anywhere: createMediaStreamSource, createScriptProcessor, AudioWorklet, createMediaStreamDestination
//   4. a Blob / File made inside src/speech, or in any file that touches a microphone stream (getUserMedia / MediaStream)
//   5. fetch / XMLHttpRequest / WebSocket / EventSource / sendBeacon inside src/speech
//   6. SpeechRecognition (or webkitSpeechRecognition) in a file that never mentions processLocally
//   7. in src/speech: a processLocally assigned something other than true
// Comments and string contents are ignored. Usage: node tools/checkPrivacy.mjs [dir ...]   (default: src)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const strip = (text) => {
  let out = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  out = out.split(/\r?\n/).map((line) => line
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")
    .replace(/\/\/.*$/, '')).join('\n');
  return out;
};

const inSpeech = (file) => /(^|[\\/])src[\\/]speech[\\/]/.test(file);

const RULES = [
  { name: 'MediaRecorder is forbidden (audio must never be recorded)', re: /\bMediaRecorder\b/ },
  { name: 'audio-input tap is forbidden (createMediaStreamSource / createScriptProcessor / AudioWorklet / createMediaStreamDestination)', re: /\b(createMediaStreamSource|createScriptProcessor|AudioWorklet\w*|createMediaStreamDestination)\b/ },
  { name: 'getUserMedia outside src/speech', re: /\b(getUserMedia|webkitGetUserMedia)\b/, when: (file) => !inSpeech(file) },
  { name: 'Blob / File made in src/speech (never create files from microphone data)', re: /\bnew\s+(Blob|File)\s*\(/, when: inSpeech },
  { name: 'network access in src/speech (fetch / XMLHttpRequest / WebSocket / EventSource / sendBeacon)', re: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/, when: inSpeech },
  { name: 'processLocally set to something other than true', re: /\bprocessLocally\s*=(?!=)\s*(?!true\b)\S/, when: inSpeech },
];

/** @returns {Array<{file, line, text, rule}>} */
export function scanSource(file, text) {
  const found = [];
  const clean = strip(text);
  const lines = clean.split('\n');
  const raw = text.split(/\r?\n/);
  const touchesMic = /\b(getUserMedia|webkitGetUserMedia|MediaStream)\b/.test(clean);
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (rule.when && !rule.when(file)) continue;
      if (rule.re.test(line)) found.push({ file, line: i + 1, text: (raw[i] ?? '').trim(), rule: rule.name });
    }
    if (touchesMic && !inSpeech(file) && /\bnew\s+(Blob|File)\s*\(/.test(line)) found.push({ file, line: i + 1, text: (raw[i] ?? '').trim(), rule: 'Blob / File in a file that touches a microphone stream' });
  });
  if (/\b(webkitSpeechRecognition|SpeechRecognition)\b/.test(clean) && !/\bprocessLocally\b/.test(clean)) {
    const at = lines.findIndex((l) => /\b(webkitSpeechRecognition|SpeechRecognition)\b/.test(l));
    found.push({ file, line: at + 1, text: (raw[at] ?? '').trim(), rule: 'SpeechRecognition used in a file that never sets processLocally (cloud recognition is forbidden)' });
  }
  return found;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

export function scanDirs(dirs = ['src']) {
  return dirs.flatMap((d) => walk(d)).flatMap((f) => scanSource(f, readFileSync(f, 'utf-8')));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = scanDirs(process.argv.length > 2 ? process.argv.slice(2) : ['src']);
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.rule}\n    ${f.text}`);
  console.log(found.length === 0 ? 'checkPrivacy: nothing found.' : `checkPrivacy: ${found.length} problem(s).`);
  process.exit(found.length === 0 ? 0 : 1);
}
