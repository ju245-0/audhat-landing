"""서비스 컨테이너: 앱 시작 시 한 번 만들어 활동에 주입한다.

활동이 이미 자체 서비스를 만드는 경우(마이크, AudioPlayer, 키 입력 필터 등)에는 어댑터가 기존 방식을 유지하되
stop()에서 확실히 해제한다. 여기 있는 항목은 "공유 가능한 것"을 주입하기 위한 자리다(공용화는 후속).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from core.integration import config as integration_config
from core.integration.messages import MessageCatalog


@dataclass
class ServiceContainer:
    tts: Any = None
    stt: Any = None
    vad: Any = None
    signal_player: Optional[Callable[[int, int], Any]] = None  # (주파수 Hz, 길이 ms)
    audio_player: Any = None
    key_input: Any = None
    messages: MessageCatalog = field(default_factory=MessageCatalog)
    config: Any = integration_config
    storage: Any = None
    design_tokens: Any = None
    interpretation_guard: Any = None
    extras: dict = field(default_factory=dict)
    speech: Any = None  # 공통 TTS 모듈(speech.service.SpeechService). interrupt()/resume()로 재생을 멈추고 이어 준다

    def stimulus_tts(self, role: str):
        """활동 자극 음성(설정 TTS_VOICES[role])으로 말하는 TTS. 공통 TTS 모듈이 없으면 시스템 TTS를 그대로 쓴다."""
        if self.speech is not None:
            return self.speech.view(role)
        return self.tts

    def require(self, *names: str) -> None:
        missing = [name for name in names if getattr(self, name) is None]
        if missing:
            raise RuntimeError(f"required services are not available: {missing}")


def build_services(*, tts=None, stt=None, vad=None, signal_player=None, audio_player=None, key_input=None,
                   storage=None, interpretation_guard=None, speech=None, **extras) -> ServiceContainer:
    """앱 시작 시 호출. 인자를 주지 않은 서비스는 None(필요한 활동이 require로 확인)."""
    from ui import design_tokens

    return ServiceContainer(
        tts=tts, stt=stt, vad=vad, signal_player=signal_player, audio_player=audio_player, key_input=key_input,
        storage=storage, design_tokens=design_tokens, interpretation_guard=interpretation_guard, extras=dict(extras),
        speech=speech,
    )
