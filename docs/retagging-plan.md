# Re-tagging plan (step 11)

Principle: **store raw data only; changing any rule re-scores everything.** Tags are derived from raw data, never the other way round.

## What a record stores, and where the tag decision is made
| activity | raw stored (data.raw / data.presented / data.settings) | pure tag function (src/activities/...) | re-derivation (`rescoreUnits`) |
|---|---|---|---|
| instruction_key | per trial `{dsl, clipId, clauseEndMs, endMs}`, every key press with `timeStamp` (pad keys, Space, Enter), instruction onset | `instructionKey/tagging.js` `tagInstructionKey` (press counts, chatter, COR/LAT windows from `settings.judgementWindows`) | YES |
| cheongbaek_flags | per block the items (expected keys, forbidden keys), `intervalMs`, every press with time, instruction onsets | `cheongbaekFlags/tagging.js` `tagInstructions` (chatter filter `settings.chatterMs`) | YES |
| shape_direction_switch | per block the described trials (rule, cue type, correct key, word onsets), `windowLensMs`, every press, cue / stimulus onsets | `shapeDirectionSwitch/tagging.js` `tagTrials` (`responseWindowMs`) | YES |
| voice_reaction | per problem the utterance list (voice, correct answer), every press, utterance onsets | `voiceReaction/tagging.js` `tagUtterances` (`settings.windows`) | YES |
| song_word | per song target onsets, every Space press, song onset | `songWord/tagging.js` `tagTargets` (`settings.windows`) | YES |
| recall_answer | per question the question + story snapshot, the transcript / typed text, timing | `qa/tagging.js` `tagAnswer` (legacy scorer; no time threshold) | YES |
| listening_in_noise | same as recall_answer + noise facts | `qa/tagging.js` | YES |
| dictation | per sentence the sentence, the transcript / typed text, timing | `dictation/tagging.js` `tagSentence` (ported classifier; no time threshold) | YES |

All eight are **YES**: every tag decision is a pure function of (raw events, settings). Nothing had to be added to what recording stores, so `recordSchemaVersion` is unchanged and no recording behavior changed.

Limits (honest):
- A press that was never captured cannot be classified. The capture length is a *progress* setting (see below). A larger HIT window can only re-judge presses that were captured (song word: HIT + late tolerance is clamped to the recorded capture end).
- A record without raw data (hand-made or very old) cannot be re-tagged: its stored tags are used and it is marked "기록 당시 태그 그대로".

## Two kinds of threshold
- **판정 기준 (judgment, re-tagged)** only classifies what was recorded. Re-applied to every stored record on view.
  instruction_key: COR / LAT window start and end, chatter; cheongbaek_flags: chatter; shape_direction_switch: response window start (anticipation boundary); voice_reaction: HIT window end, next-utterance margin, early-suspect, duplicate-press interval; song_word: HIT window end, next-target margin.
- **진행 설정 (progress, new sessions only)** changes what the participant experiences while the session runs. A stored record keeps the value it ran with.
  shape_direction_switch: response window end (sets the trial spacing); voice_reaction: late window end (how long the problem stays open); song_word: late tolerance (how long the song capture stays open); recall_answer / listening_in_noise: answer time limit.

## Where it is implemented
- `src/designer/retag.js`: `retagRecord(record, designer)` -> `{units, canRetag, reason, audit}`; `unitsForScoring`. The stored tags stay in `data.units` unchanged (= "tagsAtRecording", audit only) and are never read by scoring (a test checks the scoring sources do not mention them).
- `src/designer/thresholds.js`: `kind` of every threshold, `judgmentSettings` (record settings with the judgment values set to override-or-default; progress values stay as recorded).
- Scoring entry points: `flow/resultCards.js`, `counselor/data.js` (score text, counts, record detail), designer preview, check-mode judgment panel.
