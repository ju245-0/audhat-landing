// Builds tools/audio/ttsTexts.json: every text that must be spoken by edge-tts, taken from the app's own sources (never typed twice by hand):
//   guide_<activity>      the guide text each activity shows (GUIDE_TEXT in src/activities/<...>/activity.js)
//   reward_<k>_<M>        the 5 block reward phrases of src/config/flowTexts.json, block number M = 1..5 read as a Korean ordinal ("첫 번째")  [ASSUMPTION: M 1..5]
//   end_<activity>        "{활동 이름} 활동을 마쳤습니다. 수고하셨습니다." (src/config/flowTexts.json + the names in src/activities.js)
//   song_cue_<songId>     "제시어는 {단어}입니다." (legacy SONG_CUE_TEXT, read only) for each usable song of public/audio/song_word/manifest.web.json
//   <stimulus clips of step 7>  the regular-mode sentences (dictation), stories + questions (recall_answer), passages + questions (listening_in_noise) that have no sound yet,
//                         in the legacy stimulus voice ko-KR-InJoonNeural; ids = the ids the stimulus banks use (src/stimuli/legacy/*.json)
//   sds_stim_square_up    "네모 위" (the clip that was a 0-byte file in the legacy data), in the voice of its sibling clips
// Only fixed app texts are listed: no participant data ever goes to the TTS service.
//   node tools/audio/build_tts_texts.mjs
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withOrdinals } from '../../src/ui/ordinal.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf-8'));
const readText = (p) => readFileSync(join(ROOT, p), 'utf-8');

export const SYSTEM_VOICE = 'ko-KR-SunHiNeural'; // legacy TTS_VOICES["system"]
const GUIDE_FILES = {
  instruction_key: 'src/activities/instructionKey/activity.js',
  cheongbaek_flags: 'src/activities/cheongbaekFlags/activity.js',
  shape_direction_switch: 'src/activities/shapeDirectionSwitch/activity.js',
  voice_reaction: 'src/activities/voiceReaction/activity.js',
  song_word: 'src/activities/songWord/activity.js',
  dictation: 'src/activities/dictation/activity.js',
  recall_answer: 'src/activities/recallAnswer/activity.js',
  listening_in_noise: 'src/activities/listeningInNoise/activity.js',
};

export const spokenBlockNumber = (text, m) => withOrdinals(text, m); // the ONE ordinal helper of the app (src/ui/ordinal.js)

function guideText(file) {
  const m = /export const GUIDE_TEXT = '((?:[^'\\]|\\.)*)'/.exec(readText(file));
  if (!m) throw new Error(`GUIDE_TEXT not found in ${file}`);
  return m[1].replace(/\\(.)/g, '$1');
}

export function buildTtsTexts() {
  const activities = [...readText('src/activities.js').matchAll(/id: '([a-z_]+)', name: '([^']+)'[^}]*status: '([a-z_]+)'/g)]
    .map((m) => ({ id: m[1], name: m[2], status: m[3] })).filter((a) => a.status === 'ready');
  const flow = readJson('src/config/flowTexts.json');
  const excluded = readJson('src/config/excludedStimuli.json').songWord;
  const items = [];
  const add = (i) => items.push({ voice: SYSTEM_VOICE, ...i });

  for (const a of activities) {
    if (!GUIDE_FILES[a.id]) throw new Error(`no guide file listed for ${a.id}`);
    add({ id: `guide_${a.id}`, folder: 'flow', file: `guide_${a.id}.mp3`, kind: 'guide', activityId: a.id, text: guideText(GUIDE_FILES[a.id]) });
  }
  flow.blockEnd.rewardMessages.forEach((phrase, k) => {
    for (let m = 1; m <= 5; m += 1) {
      add({ id: `reward_${k + 1}_${m}`, folder: 'flow', file: `reward_${k + 1}_${m}.mp3`, kind: 'reward', phrase: k + 1, blockNumber: m, text: spokenBlockNumber(phrase, m) });
    }
  });
  for (const a of activities) {
    add({ id: `end_${a.id}`, folder: 'flow', file: `end_${a.id}.mp3`, kind: 'end', activityId: a.id, text: flow.blockEnd.activityEnd.replace('{A}', a.name) });
  }
  const cueTemplate = /SONG_CUE_TEXT = "([^"]+)"/.exec(readText('legacy_python/core/integration/config.py'))[1]; // read only
  const songs = readJson('public/audio/song_word/manifest.web.json').clips
    .filter((c) => !excluded.packIds.includes(c.id) && !excluded.titles.includes(c.meta?.title) && c.meta?.target_word);
  for (const s of songs) {
    add({ id: `song_cue_${s.id}`, folder: 'flow', file: `song_cue_${s.id}.mp3`, kind: 'song_cue', songId: s.id, text: cueTemplate.replace('{word}', s.meta.target_word) });
  }
  // "네모 위": same voice as the sibling stimulus clips (legacy clips.json), same file name as the 0-byte legacy file
  const siblings = readJson('legacy_python/data/shape_direction_switch/audio/clips.json');
  add({ id: 'sds_stim_square_up', folder: 'shape_direction_switch', file: 'sds_stim_square_up.mp3', kind: 'stimulus', voice: siblings.sds_stim_square_down.voice, text: '네모 위',
    // step 5 part 10 (D3): the first version had a few HF clicks inside the vowel of "위" (measured; see the report). Rate +4 % makes them nearly vanish;
    // volume +19 % brings the peak to about -4.7 dBFS = the level of the sibling clips (-3.5 .. -4.8 dBFS). Both are edge-tts parameters (no re-encoding).
    rate: '+4%', volume: '+19%' });
  addStep7Stimuli(add);
  return items;
}

export const STIMULUS_VOICE = 'ko-KR-InJoonNeural'; // legacy voice of the demo dictation / recall clips (their manifest meta) and of PASSAGE_VOICE

/** Step 7: stimulus clips of the three text / speech activities. File name = clip id (the bank ids); the LIN passage id is the legacy sha1-based id. */
function addStep7Stimuli(add) {
  const stim = (folder, id, text, extra = {}) => add({ id: `stim_${folder}_${id}`, folder, file: `${id}.mp3`, kind: 'stimulus', voice: STIMULUS_VOICE, text, ...extra });
  for (const s of readJson('src/stimuli/legacy/dictation.sentences.json').regular) stim('dictation', s.sentence_id, s.text);
  const recall = readJson('src/stimuli/legacy/recall_answer.bank.json').regular;
  for (const s of recall.stories) stim('recall_answer', s.story_id, s.text);
  for (const q of recall.questions) stim('recall_answer', q.question_id, q.question_text);
  const lin = readJson('src/stimuli/legacy/listening_in_noise.bank.json');
  for (const s of lin.stories) stim('listening_in_noise', passageClipId(s.difficulty_metadata?.tts_text ?? s.text), s.difficulty_metadata?.tts_text ?? s.text);
  for (const q of lin.questions) stim('listening_in_noise', q.question_id, q.question_text);
  addDemoBankStimuli(stim, add);
}

/** Demo banks imported from docs/demo_data (DEMO_R*, DEMO_D*, LIN_D*, demo_v*): new clips only, made in the regular audio folders under their own ids
 *  (the older demo clips come from legacy demo_content and are not listed here). Voice scripts: every line x the 3 voices. */
export const VOICE_POOL = ['ko-KR-SunHiNeural', 'ko-KR-InJoonNeural', 'ko-KR-HyunsuMultilingualNeural'];
function addDemoBankStimuli(stim, add) {
  const recall = readJson('src/stimuli/legacy/recall_answer.bank.json').demo;
  for (const s of recall.stories) if (/^DEMO_R\d+$/.test(s.story_id)) stim('recall_answer', s.story_id, s.text);
  for (const q of recall.questions) if (/^DEMO_R\d+Q/.test(q.question_id)) stim('recall_answer', q.question_id, q.question_text);
  for (const s of readJson('src/stimuli/legacy/dictation.sentences.json').demo) if (/^DEMO_D\d+$/.test(s.sentence_id)) stim('dictation', s.sentence_id, s.text);
  const scripts = readJson('src/stimuli/legacy/voice_scripts.demo2.json').scripts;
  for (const [scriptId, lines] of Object.entries(scripts)) {
    lines.forEach(([, text], index) => {
      for (const voice of VOICE_POOL) add({ id: `stim_voice_reaction_${scriptId}_${index}_${voice}`, folder: 'voice_reaction', file: `${scriptId}_${index}_${voice}.mp3`, kind: 'stimulus', voice, text, script_id: scriptId, index });
    });
  }
}

/** legacy passage_clip_id: "pass_" + the first 12 hex characters of sha1(text) */
export const passageClipId = (text) => `pass_${createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 12)}`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const items = buildTtsTexts();
  const doc = {
    provenance: 'Built by tools/audio/build_tts_texts.mjs from the app sources (guide texts, src/config/flowTexts.json, src/activities.js, the song manifest, legacy SONG_CUE_TEXT). Do not edit by hand. Clips made from it are PROVISIONAL (legacy-v0).',
    items,
  };
  writeFileSync(join(ROOT, 'tools', 'audio', 'ttsTexts.json'), `${JSON.stringify(doc, null, 2)}\n`, 'utf-8');
  console.log(`ttsTexts.json: ${items.length} texts (${[...new Set(items.map((i) => i.kind))].map((k) => `${k} ${items.filter((i) => i.kind === k).length}`).join(', ')})`);
  if (!existsSync(join(ROOT, 'tools', 'audio', 'ttsTexts.json'))) process.exit(1);
}
