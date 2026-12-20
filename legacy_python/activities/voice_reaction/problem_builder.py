import random

from activities.voice_reaction.config import MODE, VOICE_POOL
from activities.voice_reaction.manifest import Manifest
from activities.voice_reaction.schema import Problem, ProblemUtterance, ScriptUtterance


def build_problem(
    script_id: str,
    utterances: list[ScriptUtterance],
    manifest: Manifest,
    seed: int,
    voice_pool: list[str] = VOICE_POOL,
    mode: str = MODE,
) -> Problem:
    rng = random.Random(seed)
    speakers = sorted({u.speaker for u in utterances})

    voices = list(voice_pool)
    rng.shuffle(voices)
    speaker_voice_map = dict(zip(speakers, voices))

    reference_speaker = rng.choice(speakers)

    problem_utterances = []
    for u in utterances:
        voice = speaker_voice_map[u.speaker]
        entry = manifest.utterance(script_id, u.index, voice)
        correct_key = ("F" if u.speaker == reference_speaker else "J") if u.is_transition else None
        problem_utterances.append(
            ProblemUtterance(
                index=u.index,
                script_speaker=u.speaker,
                tts_voice_id=voice,
                is_reference=(u.speaker == reference_speaker),
                prev_speaker=u.prev_speaker,
                is_first=u.is_first,
                is_transition=u.is_transition,
                correct_key=correct_key,
                file=entry.file,
                duration_ms=entry.duration_ms,
            )
        )

    n = len(problem_utterances)
    m = sum(1 for u in problem_utterances if u.is_transition)
    return Problem(
        script_id=script_id,
        mode=mode,
        speaker_voice_map=speaker_voice_map,
        reference_speaker=reference_speaker,
        seed=seed,
        utterances=problem_utterances,
        n=n,
        m=m,
    )
