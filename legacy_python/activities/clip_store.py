"""짧은 음성 클립 보관소: 없는 클립만 TTS로 만들어 파일로 저장하고, 샘플·길이를 읽어 준다(청기백기 지시, 모양 방향 바꾸기 단서·자극, 소음 속 듣기 샘플 지문과 소음 문장).

- 문구와 목소리가 같으면 같은 파일을 재사용한다(파일 이름은 clip_id).
- 합성 함수는 주입할 수 있다(테스트는 네트워크 없이 가짜 합성을 쓴다). 기본은 공통 TTS 모듈의 synthesize_to_file(edge-tts).
- 전체 음원을 미리 만드는 일(Phase 3 지문)과 다르다: 여기서는 활동을 처음 돌릴 때 필요한 소량만 만든다.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable

import numpy as np

SAMPLE_RATE = 24000  # activities.voice_reaction.audio_player.SAMPLE_RATE와 같다


def default_synth(text: str, voice: str, path: str) -> None:
    from speech.service import default_service

    default_service().synthesize_to_file(text, voice, path)


class ClipStore:
    def __init__(self, directory: Path | str, synth: Callable[[str, str, str], None] | None = None, player=None):
        self.directory = Path(directory)
        self._synth = synth or default_synth
        self._player = player
        self._index_path = self.directory / "clips.json"

    # ------------------------------------------------------------ 목록(어떤 문구/목소리로 만들었는지)
    def _index(self) -> dict:
        if self._index_path.exists():
            try:
                return json.loads(self._index_path.read_text(encoding="utf-8"))
            except ValueError:
                return {}
        return {}

    def path(self, clip_id: str) -> Path:
        return self.directory / f"{clip_id}.mp3"

    def ensure(self, clip_id: str, text: str, voice: str) -> Path:
        """clip_id의 파일이 있고 만들 때의 문구/목소리가 같으면 그대로 쓰고, 아니면 새로 만든다."""
        path = self.path(clip_id)
        index = self._index()
        if path.is_file() and index.get(clip_id) == {"text": text, "voice": voice}:
            return path
        self.directory.mkdir(parents=True, exist_ok=True)
        self._synth(text, voice, str(path))
        index[clip_id] = {"text": text, "voice": voice}
        self._index_path.write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return path

    def ensure_all(self, specs: dict[str, tuple[str, str]]) -> dict[str, Path]:
        return {clip_id: self.ensure(clip_id, text, voice) for clip_id, (text, voice) in specs.items()}

    # ------------------------------------------------------------ 읽기
    def player(self):
        if self._player is None:
            from activities.voice_reaction.audio_player import AudioPlayer

            self._player = AudioPlayer()
        return self._player

    def samples(self, path: Path | str) -> np.ndarray:
        return self.player().samples(str(path))

    def duration_ms(self, path: Path | str) -> float:
        return len(self.samples(path)) * 1000.0 / SAMPLE_RATE


def speech_bounds_ms(samples: np.ndarray, threshold_db: float = -40.0, frame_ms: float = 10.0) -> tuple[float, float]:
    """앞뒤 무음을 뺀 말이 나는 구간(시작 ms, 끝 ms). 결정점 음절 비례 추정에서 말이 나는 구간만 나누는 데 쓴다.
    임계값은 최대 진폭 대비 dB. 소리가 전혀 없으면 (0, 전체 길이)."""
    n = len(samples)
    total = n * 1000.0 / SAMPLE_RATE
    if n == 0 or float(np.max(np.abs(samples))) == 0.0:
        return 0.0, total
    frame = max(1, int(SAMPLE_RATE * frame_ms / 1000))
    cut = float(np.max(np.abs(samples))) * 10 ** (threshold_db / 20)
    loud = [i for i in range(0, n, frame) if float(np.max(np.abs(samples[i : i + frame]))) >= cut]
    return loud[0] * 1000.0 / SAMPLE_RATE, min(total, (loud[-1] + frame) * 1000.0 / SAMPLE_RATE)
