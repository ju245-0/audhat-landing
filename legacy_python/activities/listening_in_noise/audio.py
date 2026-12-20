"""소음 속 듣기 음원 만들기와 재생. 기억하고 답변하기 창이 쓰는 TTS 인터페이스(speak(text))를 흉내 낸다:
지문 문장이면 소음을 섞어 재생하고, 그 밖의 문장(질문, "다음 질문입니다.")은 원래 TTS로 읽는다.

- 지문은 PASSAGE_VOICE로, 소음은 BABBLE['voices'](지문 목소리 제외)의 일상 문장으로 만든다. 소음은 재생할 때마다 새로 섞는다.
- 지금 단계는 샘플 지문만 쓴다. 전체 지문 은행의 음원은 사용자 검토 뒤에 만든다.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from pathlib import Path

import numpy as np

from activities.clip_store import ClipStore
from activities.listening_in_noise import config, mixer

REPO_ROOT = Path(__file__).resolve().parents[2]
AUDIO_DIR = REPO_ROOT / "data" / "listening_in_noise" / "audio"  # 음원은 앱 실행에 필요한 자료라 data/ 아래 기록 폴더와 달리 저장소에 둔다
HERE = Path(__file__).parent


def passage_clip_id(text: str) -> str:
    return "pass_" + hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def babble_sentences() -> list[dict]:
    return json.loads((HERE / config.BABBLE_SENTENCES_FILE).read_text(encoding="utf-8"))["sentences"]


def babble_specs(voices: list[str] | None = None) -> dict[str, tuple[str, str]]:
    voices = voices or config.BABBLE["voices"]
    return {f"bab_{v.split('-')[-1].replace('Neural', '')}_{s['id']}": (s["text"], v) for v in voices for s in babble_sentences()}


def load_babble_clips(store: ClipStore, voices: list[str] | None = None) -> list[mixer.Clip]:
    clips = []
    for clip_id, (text, voice) in babble_specs(voices).items():
        clips.append(mixer.Clip(clip_id, voice, store.samples(store.ensure(clip_id, text, voice))))
    return clips


def render_passage(text: str, store: ClipStore, talkers: int, snr_db: float, seed: int | None = None,
                   voices: list[str] | None = None) -> tuple[np.ndarray, dict]:
    """지문 하나에 새 소음을 섞은 소리와 기록용 정보."""
    passage = store.samples(store.ensure(passage_clip_id(text), text, config.PASSAGE_VOICE))
    clips = load_babble_clips(store, voices)
    out, meta = mixer.mix(passage, clips, talkers, snr_db, seed=seed, voices=voices)
    meta.update({"passage_clip": passage_clip_id(text), "passage_voice": config.PASSAGE_VOICE})
    return out, meta


class SoundOut:
    """샘플 배열을 끝까지(또는 stop()까지) 재생하는 블로킹 출력. 테스트는 가짜로 바꾼다."""

    def __init__(self):
        self._stop = threading.Event()

    def play(self, samples: np.ndarray) -> None:
        import sounddevice as sd

        self._stop.clear()
        sd.play(samples, config.SAMPLE_RATE)
        end = time.monotonic() + len(samples) / config.SAMPLE_RATE + 0.5
        while time.monotonic() < end and not self._stop.is_set():
            time.sleep(0.02)
        sd.stop()

    def stop(self) -> None:
        self._stop.set()


class NoisyPassageTTS:
    """recall 창의 TTS 자리에 들어가는 객체. passages = {지문 문장: story_id}."""

    def __init__(self, base_tts, passages: dict[str, str], store: ClipStore, talkers: int, snr_db: float,
                 out: SoundOut | None = None, seed: int | None = None, tts_texts: dict | None = None):
        self.base = base_tts
        self.passages = dict(passages)
        self.store, self.talkers, self.snr_db, self.seed = store, talkers, snr_db, seed
        self.out = out or SoundOut()
        self.mix_log: dict[str, dict] = {}  # story_id -> 마지막 소음 정보(원자료)
        self.tts_texts = dict(tts_texts or {})  # 화면 문장 -> 음성으로 읽을 문장(없으면 그대로)

    def speak(self, text: str) -> None:
        story_id = self.passages.get(text)
        if story_id is None:
            self.base.speak(text)
            return
        samples, meta = render_passage(self.tts_texts.get(text, text), self.store, self.talkers, self.snr_db, self.seed)
        self.mix_log[story_id] = meta
        self.out.play(samples)

    def stop(self) -> None:
        self.out.stop()
