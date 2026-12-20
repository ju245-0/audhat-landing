// Stimulus provider: the ONLY thing activities ask for sounds and problem material. Activities never know file names,
// folders or sentences. Today it reads public/audio/... manifests through src/audio/ (stimulusSetVersion "legacy-v0") plus
// legacy-ported JSON under src/stimuli/legacy/. When the stimulus database exists, only this file changes.
//
//   const provider = createStimulusProvider({ loader, mode: 'regular' });
//   const material = await provider.voiceReaction();            // scripts + clip lookup + settings
//   const { buffer, entry } = await provider.loadClip('voice_reaction', clipId);
//   await provider.stimulusSetVersion('voice_reaction');         // goes into every saved record
import { createAudioLoader } from '../audio/index.js';
import { parseScript } from '../activities/voiceReaction/problemBuilder.js';
import regularScripts from './legacy/voice_scripts.regular.json';
import demoScripts from './legacy/voice_scripts.demo.json';
import demo2Scripts from './legacy/voice_scripts.demo2.json';
import voiceSettings from './legacy/voice_reaction.settings.json';
import excluded from '../config/excludedStimuli.json';
import { clipTable } from '../activities/common.js';
import dictationBank from './legacy/dictation.sentences.json';
import recallBank from './legacy/recall_answer.bank.json';
import linBank from './legacy/listening_in_noise.bank.json';

// activity id (src/activities.js) -> audio folder name under public/audio/. Folders are NOT renamed.
export const AUDIO_FOLDERS = Object.freeze({
  instruction_key: 'cheonggi_baekgi',
  cheongbaek_flags: 'cheongbaek_flags',
  shape_direction_switch: 'shape_direction_switch',
  voice_reaction: 'voice_reaction',
  song_word: 'song_word',
  recall_answer: 'recall_answer',
  listening_in_noise: 'listening_in_noise',
  dictation: 'dictation',
  flow: 'flow', // not an activity: the sounds of the daily flow (guide, block reward, activity end, song cue)
});

/**
 * Demo-only hook. A manifest entry may later carry `demoOnly: true`; such an entry is then offered in demo mode only.
 * Today no entry has the flag, so this changes nothing: regular and demo use ONE shared pool.
 * [ASSUMPTION] "filtered in demo mode" = demo-only entries are hidden outside demo mode.
 */
export function isEntryAvailable(entry, mode) {
  return entry?.demoOnly === true ? mode === 'demo' : true;
}

/**
 * Length of a clip in ms: the manifest value when it has one, otherwise an ESTIMATE from the file size (edge-tts mp3, 48 kbit/s = 6000 bytes per second;
 * [ASSUMPTION], used only for the time estimate - playback always uses the decoded length).
 */
export const clipMs = (clip) => (!clip ? null : (clip.duration_ms ?? (clip.bytes ? Math.round(clip.bytes / 6) : null)));

export function createStimulusProvider({
  loader = createAudioLoader(), mode = 'regular', folders = AUDIO_FOLDERS,
  scripts = { ...regularScripts.scripts, ...demoScripts.scripts, ...demo2Scripts.scripts }, settings = voiceSettings,
} = {}) {
  const folderOf = (activityId) => {
    const folder = folders[activityId];
    if (!folder) throw new TypeError(`unknown activity "${activityId}"`);
    return folder;
  };
  const visible = (entry) => isEntryAvailable(entry, mode);

  async function manifestOf(activityId) {
    return loader.loadManifest(folderOf(activityId));
  }

  return {
    mode,
    /** Version label of the stimulus set the activity will use (saved in every record). */
    async stimulusSetVersion(activityId) {
      return (await manifestOf(activityId)).stimulusSetVersion;
    },
    async isProvisional(activityId) {
      return (await manifestOf(activityId)).provisional;
    },
    /** Clip entries that this mode may use (copies). */
    async listClips(activityId) {
      return (await manifestOf(activityId)).clips.filter(visible).map((c) => ({ ...c }));
    },
    /** Decoded clip: { id, buffer, entry }. */
    async loadClip(activityId, clipId) {
      const entry = (await manifestOf(activityId)).clips.find((c) => c.id === clipId);
      if (entry && !visible(entry)) throw new RangeError(`Clip "${clipId}" is not available in ${mode} mode.`);
      return loader.loadClip(folderOf(activityId), clipId);
    },

    /**
     * Sounds of the daily flow. Every lookup returns { activityId: 'flow', clipId, durationMs } or null ("not available": the UI then
     * keeps the text-only behavior). A missing 'flow' manifest or a 0-byte clip simply gives null everywhere.
     *   guide(activityId)            the spoken guide of an activity
     *   reward(phrase, blockNumber)  block reward phrase 1..5 with the block number 1..5 read as an ordinal
     *   end(activityId)              "{활동 이름} 활동을 마쳤습니다. 수고하셨습니다."
     *   songCue(songId)              "제시어는 {단어}입니다."
     */
    async flowSounds() {
      let clips = [];
      try { clips = await this.listClips('flow'); } catch { clips = []; }
      const byId = new Map(clips.filter((c) => (c.bytes ?? 1) > 0).map((c) => [c.id, c]));
      const ref = (id) => (byId.has(id) ? { activityId: 'flow', clipId: id, durationMs: byId.get(id).duration_ms ?? null } : null);
      return {
        guide: (activityId) => ref(`guide_${activityId}`),
        reward: (phrase, blockNumber) => ref(`reward_${phrase}_${blockNumber}`),
        end: (activityId) => ref(`end_${activityId}`),
        songCue: (songId) => ref(`song_cue_${songId}`),
        ids: () => [...byId.keys()],
      };
    },

    /** Clip table of cheongbaek flags: { has, durationMs, sha256, ids }. */
    async cheongbaekFlags() { return clipTable(await this.listClips('cheongbaek_flags')); },
    /** Clip table of shape / direction switch. A clip with 0 bytes (missing sound) counts as absent. */
    async shapeDirectionSwitch() { return clipTable(await this.listClips('shape_direction_switch')); },

    /** Instruction key: the instruction sentences that have audio (dsl -> clip with its clause timing). */
    async instructionKey() {
      const clips = (await this.listClips('instruction_key')).filter((c) => c.meta?.dsl && (c.bytes ?? 1) > 0);
      const table = clipTable(clips);
      const byDsl = new Map(clips.map((c) => [c.meta.dsl, { id: c.id, clauses: c.meta.clauses ?? [], text: c.meta.text ?? null }]));
      return { dsls: () => [...byDsl.keys()], clipOfDsl: (dsl) => byDsl.get(dsl) ?? null, durationMs: table.durationMs, sha256: table.sha256 };
    },

    /** Song word: songs that may be used. Excluded songs (src/config/excludedStimuli.json) are never returned. */
    async songWord() {
      const bad = excluded.songWord;
      const clips = (await this.listClips('song_word')).filter((c) => Array.isArray(c.meta?.target_onsets_ms) && (c.bytes ?? 1) > 0
        && !bad.packIds.includes(c.id) && !bad.titles.includes(c.meta?.title));
      const table = clipTable(clips);
      return {
        songs: clips.map((c) => ({ id: c.id, clipId: c.id, durationMs: c.duration_ms, targetWord: c.meta.target_word ?? '', targetOnsetsMs: c.meta.target_onsets_ms, title: c.meta.title ?? null })),
        sha256: table.sha256,
      };
    },

    /**
     * Material for voice reaction: which scripts exist, how to find the clip of (script, index, voice), the guide / cue clips
     * per voice, and the provisional settings (windows, gaps). Scripts without a complete set of clips are left out.
     */
    async voiceReaction() {
      const clips = (await manifestOf('voice_reaction')).clips.filter(visible);
      const utterance = new Map();
      const lines = new Map();
      for (const c of clips) {
        const m = c.meta;
        if (m && m.script_id !== undefined) utterance.set(`${m.script_id}|${m.index}|${m.voice}`, c);
        else if (m && m.kind) lines.set(`${m.kind}|${m.voice}`, c);
      }
      const lookupClip = (scriptId, index, voice) => {
        const c = utterance.get(`${scriptId}|${index}|${voice}`);
        if (!c) throw new RangeError(`no clip for script ${scriptId} #${index} in voice ${voice}`);
        return { clipId: c.id, durationMs: c.duration_ms, sha256: c.sha256 };
      };
      const usable = {};
      for (const [id, lines2] of Object.entries(scripts)) {
        const parsed = parseScript(lines2);
        const complete = parsed.every((u) => settings.voicePool.every((voice) => utterance.has(`${id}|${u.index}|${voice}`)));
        if (complete) usable[id] = parsed;
      }
      const voiceLine = (kind, voice) => {
        const c = lines.get(`${kind}|${voice}`);
        if (!c) throw new RangeError(`no ${kind} clip for voice ${voice}`);
        return { clipId: c.id, durationMs: c.duration_ms };
      };
      return { settings, scripts: usable, scriptIds: Object.keys(usable).sort(), lookupClip, voiceLine };
    },
    /**
     * Step 7. Dictation (받아 말하기): the sentences that have a usable clip. Demo mode uses the demo sentences, every other mode the regular ones
     * (the two banks are different sets; both come from the legacy app). { sentences: [{ ...sentence, clipId, durationMs, sha256 }] }
     */
    async dictation() {
      const clips = new Map((await this.listClips('dictation')).filter((c) => (c.bytes ?? 1) > 0).map((c) => [c.id, c]));
      const pool = mode === 'demo' ? dictationBank.demo : dictationBank.regular;
      const sentences = pool.filter((s) => clips.has(s.sentence_id)).map((s) => ({ ...s, clipId: s.sentence_id, durationMs: clipMs(clips.get(s.sentence_id)), sha256: clips.get(s.sentence_id).sha256 ?? null }));
      return { sentences, sha256: (id) => clips.get(id)?.sha256 ?? null, durationMs: (id) => clipMs(clips.get(id)) };
    },

    /** Step 7. Story + question material of 기억하고 답변하기 / 소음 속 듣기 (shared shape). Stories / questions without a usable clip are left out. */
    async recallAnswer() { return this.storyBank('recall_answer', mode === 'demo' ? recallBank.demo : recallBank.regular, (s) => s.story_id); },
    async listeningInNoise() {
      const material = await this.storyBank('listening_in_noise', linBank, (s, byText) => byText.get(s.difficulty_metadata?.tts_text ?? s.text) ?? null);
      const clips = (await this.listClips('listening_in_noise')).filter((c) => (c.bytes ?? 1) > 0 && c.meta?.voice && String(c.id).startsWith('bab_'));
      return { ...material, babble: clips.map((c) => ({ clipId: c.id, voice: c.meta.voice })) };
    },
    async storyBank(activityId, bank, storyClipId) {
      const clips = new Map((await this.listClips(activityId)).filter((c) => (c.bytes ?? 1) > 0).map((c) => [c.id, c]));
      const byText = new Map([...clips.values()].filter((c) => c.meta?.text).map((c) => [c.meta.text, c.id]));
      const withClip = (clipId) => (clipId && clips.has(clipId) ? { clipId, durationMs: clipMs(clips.get(clipId)), sha256: clips.get(clipId).sha256 ?? null } : null);
      const questions = bank.questions.map((q) => ({ ...q, ...(withClip(q.question_id) ?? { clipId: null }) }));
      const stories = bank.stories.map((s) => ({ ...s, ...(withClip(storyClipId(s, byText)) ?? { clipId: null }) }))
        .filter((s) => s.clipId && questions.filter((q) => q.story_id === s.story_id && q.clipId).length >= 2);
      const ids = new Set(stories.map((s) => s.story_id));
      const next = withClip('NEXT_QUESTION');
      return { stories, questions: questions.filter((q) => ids.has(q.story_id) && q.clipId), nextQuestion: next, sha256: (id) => clips.get(id)?.sha256 ?? null, durationMs: (id) => clipMs(clips.get(id)) };
    },
  };
}
