// Registry of the finished activities: how to load an activity's stimulus material, how big its stimulus pool is, how long one item
// takes (for the time budget) and how to create it. The screens only use this table; they never know an activity by name.
import voiceSettings from '../stimuli/legacy/voice_reaction.settings.json';
import cheongbaekSettings from '../stimuli/legacy/cheongbaek_flags.settings.json';
import shapeSettings from '../stimuli/legacy/shape_direction_switch.settings.json';
import instructionSettings from '../stimuli/legacy/instruction_key.settings.json';
import songSettings from '../stimuli/legacy/song_word.settings.json';
import { createVoiceReactionActivity } from './voiceReaction/activity.js';
import { averageProblemSeconds } from './voiceReaction/stimulusSeconds.js';
import { createCheongbaekActivity } from './cheongbaekFlags/activity.js';
import { createShapeSwitchActivity } from './shapeDirectionSwitch/activity.js';
import { createInstructionKeyActivity } from './instructionKey/activity.js';
import { createSongWordActivity } from './songWord/activity.js';
import { judgementWindows } from './instructionKey/judgement.js';
import { isValidItem, parseDsl } from './instructionKey/items.js';
import { withPace, withSongWindows } from './overrides.js';
import { getActiveDesigner } from '../designer/active.js';
import { applyThresholds } from '../designer/thresholds.js';
import dictationSettings from '../stimuli/legacy/dictation.settings.json';
import recallSettings from '../stimuli/legacy/recall_answer.settings.json';
import linSettings from '../stimuli/legacy/listening_in_noise.settings.json';
import inputConfig from '../config/inputMethod.json';
import { createDictationActivity } from './dictation/activity.js';
import { createRecallAnswerActivity } from './recallAnswer/activity.js';
import { createListeningInNoiseActivity } from './listeningInNoise/activity.js';

const voice = withPace('voice_reaction', voiceSettings);
const cheongbaek = withPace('cheongbaek_flags', cheongbaekSettings);
const shape = withPace('shape_direction_switch', shapeSettings);
const song = withSongWindows(songSettings);

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Step 7 time estimates. Every number is an ASSUMPTION (replace with measured values after the pilot):
const TYPICAL_ANSWER_S = 6; // how long an answer takes (speaking / typing, then Enter)
const DICTATION_FIXED_S = 1.4; // cue tone + gap + signal tone + the pause between sentences (see dictation.settings.json)
const storySeconds = (m, s) => {
  const ms = (x) => (x.durationMs ?? 0) / 1000;
  const stories = m.stories.length ? mean(m.stories.map(ms)) : 15;
  const questions = m.questions.length ? mean(m.questions.map(ms)) : 4;
  const perQuestion = questions + 0.5 + TYPICAL_ANSWER_S; // an answer ends early with Enter (the 10 s window is only the upper bound)
  return s.beepMs / 1000 + stories + s.gapStoryToQuestionMs / 1000 + s.questionsPerStory * perQuestion + s.betweenStoriesMs / 1000;
};

export const ACTIVITY_MODULES = {
  voice_reaction: {
    settings: () => voice,
    load: (provider) => provider.voiceReaction(),
    capacity: (m) => m.scriptIds.length,
    itemStimulusS: (m) => averageProblemSeconds(m),
    create: (args) => createVoiceReactionActivity(args),
  },
  cheongbaek_flags: {
    settings: () => cheongbaek,
    load: (provider) => provider.cheongbaekFlags(),
    capacity: () => null, // instructions are generated
    itemStimulusS: () => Math.max(cheongbaek.level.intervalS, 2.8 + (cheongbaek.level.responseAfterEndS ?? 0)), // median sentence 2.8 s + the answer time after it  [ASSUMPTION]
    create: (args) => createCheongbaekActivity(args),
  },
  shape_direction_switch: {
    settings: () => shape,
    load: (provider) => provider.shapeDirectionSwitch(),
    capacity: () => null, // trials are generated
    // one trial = response window + gap, plus the cue (voice + prep time) shared by 4 trials
    itemStimulusS: (_m, s = shape) => s.responseWindowMs[1] / 1000 + s.level.itiS + (s.cueDurationMsFallback / 1000 + s.level.prepS) / s.generator.betweenCuesFixed,
    create: (args) => createShapeSwitchActivity(args),
  },
  instruction_key: {
    settings: () => ({ ...instructionSettings, judgementWindows: judgementWindows() }),
    load: (provider) => provider.instructionKey(),
    capacity: (m) => {
      const skip = new Set(instructionSettings.practiceDsls.map((d) => parseDsl(d).dsl));
      return m.dsls().filter((d) => { const it = parseDsl(d); return !skip.has(it.dsl) && isValidItem(it); }).length;
    },
    // sentence + pause + the legacy minimum response time
    itemStimulusS: (m) => (m.dsls().length ? mean(m.dsls().map((d) => m.durationMs(m.clipOfDsl(d).id) / 1000)) : 6) + instructionSettings.itiMs / 1000 + instructionSettings.minResponseS, // [ASSUMPTION] 6 s sentence when there is no audio
    create: (args) => createInstructionKeyActivity(args),
  },
  song_word: {
    settings: () => song,
    load: (provider) => provider.songWord(),
    capacity: (m) => m.songs.length,
    itemStimulusS: (m) => (m.songs.length ? mean(m.songs.map((s) => s.durationMs)) / 1000 : 0) + (song.windows.hitEndMs + song.windows.lateToleranceMs) / 1000 + song.betweenSongsS,
    create: (args) => createSongWordActivity(args),
  },
  dictation: {
    settings: () => ({ ...dictationSettings, maxListenS: inputConfig.maxListenSeconds }),
    load: (provider) => provider.dictation(),
    capacity: (m) => m.sentences.length,
    itemStimulusS: (m) => (m.sentences.length ? mean(m.sentences.map((x) => (x.durationMs ?? 3000) / 1000)) : 3) + DICTATION_FIXED_S + TYPICAL_ANSWER_S,
    create: (args) => createDictationActivity(args),
    textInput: true, // the answer is spoken (on-device recognition) or typed: the app passes { speech, inputMode, inputInfo }
  },
  recall_answer: {
    settings: () => recallSettings,
    load: (provider) => provider.recallAnswer(),
    capacity: (m) => m.stories.length,
    itemStimulusS: (m) => storySeconds(m, recallSettings),
    create: (args) => createRecallAnswerActivity(args),
    keyboardOnly: true, // typed answers only (no voice answer)
    textInput: true, // the answer is spoken (on-device recognition) or typed: the app passes { speech, inputMode, inputInfo }
  },
  listening_in_noise: {
    settings: () => linSettings,
    load: (provider) => provider.listeningInNoise(),
    capacity: (m) => m.stories.length,
    itemStimulusS: (m) => storySeconds(m, linSettings) + (linSettings.babble.leadInMs + linSettings.babble.tailMs) / 1000,
    create: (args) => createListeningInNoiseActivity(args),
    keyboardOnly: true, // typed answers only (no voice answer)
    textInput: true, // the answer is spoken (on-device recognition) or typed: the app passes { speech, inputMode, inputInfo }
  },
};

// Step 10 (designer mode): the designer's tag-threshold overrides are laid over every activity's settings (blank = default; nothing is
// overridden while the designer settings are empty). They apply to sessions started afterwards; a saved record keeps the settings it ran with.
for (const [id, mod] of Object.entries(ACTIVITY_MODULES)) {
  const original = mod.settings;
  mod.settings = () => applyThresholds(id, original(), getActiveDesigner());
}

export const hasModule = (id) => Object.hasOwn(ACTIVITY_MODULES, id);
