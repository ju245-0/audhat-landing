"""공통 TTS 모듈. 앱의 모든 음성 출력(시스템 안내, 활동 자극 음성)이 여기를 거친다.

- 합성은 Edge TTS, 재생은 playsound3(비차단 재생 + 대기)다. 음성은 core/integration/config.py의 TTS_VOICES에서 한 곳으로 관리한다.
- interrupt()를 부르면 지금 재생 중인 음성이 바로 멈추고 그 speak()가 돌아온다(창 닫기 확인창·테스트 모드 "기록" 버튼의 일시정지용).
  멈춘 음성은 InterruptedSpeech를 올리지 않고 조용히 끝난다. 이어서 다시 재생할지는 호출한 활동이 정한다.
- Edge가 실패하면(403, 오프라인 등) 설정(TTS_FALLBACK)된 오프라인 음성(pyttsx3)으로 바꿔 말한다.
- 활동 코드에는 speak(text)만 있는 TextToSpeech 모양의 view(role)를 넘긴다.
"""
from __future__ import annotations

import asyncio
import os
import tempfile
import threading
from typing import Callable, Optional

from speech.tts import TextToSpeech

SYSTEM_ROLE = "system"


class EdgeBackend:
    """Edge TTS 합성 + playsound3 재생. 재생 중에도 stop()으로 끊을 수 있다."""

    def __init__(self, rate: str = "+0%"):
        self.rate = rate
        self._lock = threading.Lock()
        self._sound = None

    def speak(self, text: str, voice: str, cancelled: threading.Event) -> None:
        import edge_tts

        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as handle:
            path = handle.name
        try:
            async def synth() -> None:
                await edge_tts.Communicate(text, voice=voice, rate=self.rate).save(path)

            asyncio.run(synth())
            self.play_file(path, cancelled)
        finally:
            try:
                os.remove(path)
            except OSError:
                pass

    def play_file(self, path: str, cancelled: threading.Event) -> None:
        """미리 만든 음원 파일을 재생한다(끝날 때까지 블로킹, cancelled가 켜지면 바로 멈춘다)."""
        from playsound3 import playsound

        if cancelled.is_set():
            return
        sound = playsound(str(path), block=False)
        with self._lock:
            self._sound = sound
        try:
            while sound.is_alive():
                if cancelled.is_set():
                    sound.stop()
                    return
                cancelled.wait(0.03)
        finally:
            with self._lock:
                self._sound = None

    def stop(self) -> None:
        with self._lock:
            sound = self._sound
        if sound is not None:
            try:
                sound.stop()
            except Exception:  # noqa: BLE001
                pass


class Pyttsx3Backend:
    """오프라인 대체 음성(Windows SAPI)."""

    def __init__(self, voice_name_contains: str = "Korean", rate: int = 170):
        self.voice_name_contains = voice_name_contains
        self.rate = rate

    def speak(self, text: str, voice: str, cancelled: threading.Event) -> None:
        import pyttsx3

        if cancelled.is_set():
            return
        engine = pyttsx3.init()
        engine.setProperty("rate", self.rate)
        for candidate in engine.getProperty("voices"):
            if self.voice_name_contains.lower() in candidate.name.lower():
                engine.setProperty("voice", candidate.id)
                break
        engine.say(text)
        engine.runAndWait()
        engine.stop()

    def stop(self) -> None:  # SAPI 재생은 중간에 끊지 못한다(짧은 안내문 단위라 끝날 때까지 기다린다)
        pass


class RoleTTS(TextToSpeech):
    """활동에 넘기는 view. speak(text)는 service.speak(text, voice=이 view의 음성)과 같다."""

    def __init__(self, service: "SpeechService", voice: str):
        self._service = service
        self.voice = voice

    def speak(self, text: str) -> None:
        self._service.speak(text, voice=self.voice)


class SpeechService:
    def __init__(self, voices: Optional[dict] = None, rate: Optional[str] = None, fallback: Optional[dict] = None,
                 primary=None, fallback_backend=None):
        from core.integration import config

        self.voices = dict(config.TTS_VOICES if voices is None else voices)
        self.rate = config.TTS_RATE if rate is None else rate
        fallback = dict(config.TTS_FALLBACK if fallback is None else fallback)
        self.primary = primary or EdgeBackend(self.rate)
        self._fallback_enabled = bool(fallback.get("enabled", True))
        self._fallback_backend = fallback_backend or (
            Pyttsx3Backend(fallback.get("voice_name_contains", "Korean"), fallback.get("rate", 170)) if self._fallback_enabled else None)
        self.primary_failed = False
        self.last_error: Optional[str] = None
        self.spoken: list[tuple[str, str]] = []  # (음성, 문장) 기록 - 점검과 테스트용
        self.prebuilt: dict[tuple[str, str], str] = {}  # (음성, 문장) -> 미리 만든 음원 파일. 시연 모드가 켠다(없으면 항상 합성)
        self._cancelled = threading.Event()
        self._interrupt_epoch = 0

    # --- 음성 선택
    def voice_for(self, role: str) -> str:
        if role in self.voices:
            return self.voices[role]
        return self.voices[SYSTEM_ROLE]

    def view(self, role: str = SYSTEM_ROLE) -> RoleTTS:
        return RoleTTS(self, self.voice_for(role))

    def voice_view(self, voice: str) -> RoleTTS:
        """화자 음성처럼 voice id를 직접 정해야 할 때."""
        return RoleTTS(self, voice)

    # --- 재생
    def speak(self, text: str, role: str = SYSTEM_ROLE, voice: Optional[str] = None) -> None:
        if voice is None and role == SYSTEM_ROLE:  # 시스템 문구는 서수("1번째")를 "첫 번째"처럼 읽히게 바꿔서 말한다
            from core.integration.korean import to_spoken

            text = to_spoken(text)
        voice = voice or self.voice_for(role)
        self.spoken.append((voice, text))
        if self._cancelled.is_set():
            return
        prebuilt = self.prebuilt.get((voice, text))
        if prebuilt and not self.primary_failed:  # 시연용으로 미리 만들어 둔 음원이 있으면 합성하지 않고 그것을 재생한다
            try:
                self.primary.play_file(prebuilt, self._cancelled)
                return
            except Exception:  # noqa: BLE001 - 파일 재생이 안 되면 평소처럼 합성한다
                if self._cancelled.is_set():
                    return
        if not self.primary_failed:
            try:
                self.primary.speak(text, voice, self._cancelled)
                return
            except Exception as error:  # noqa: BLE001
                if self._cancelled.is_set():
                    return
                self.primary_failed = True
                self.last_error = f"{type(error).__name__}: {error}"
        if self._fallback_backend is None:
            raise RuntimeError(f"TTS failed and no fallback is enabled: {self.last_error}")
        self._fallback_backend.speak(text, voice, self._cancelled)

    def load_prebuilt(self, index_path) -> int:
        """미리 만든 음원 색인(JSON: [{"voice", "text", "file"}...], file은 색인 파일 기준 상대 경로)을 읽는다. 읽은 개수를 돌려 준다."""
        import json
        from pathlib import Path

        index_path = Path(index_path)
        entries = json.loads(index_path.read_text(encoding="utf-8"))
        for entry in entries:
            self.prebuilt[(entry["voice"], entry["text"])] = str((index_path.parent / entry["file"]).resolve())
        return len(entries)

    def clear_prebuilt(self) -> None:
        self.prebuilt.clear()

    def play_file(self, path: str) -> None:
        """미리 만든 음원 파일(mp3/wav)을 재생한다. interrupt()로 멈출 수 있다. 실패하면 예외를 올린다."""
        self.primary.play_file(path, self._cancelled)

    def interrupt(self) -> None:
        """재생 중인 음성을 끊고, resume()을 부르기 전까지 들어오는 speak()도 바로 돌아가게 한다."""
        self._interrupt_epoch += 1
        self._cancelled.set()
        self.primary.stop()

    def resume(self) -> None:
        self._cancelled.clear()

    @property
    def interrupted(self) -> bool:
        return self._cancelled.is_set()

    @property
    def interrupt_epoch(self) -> int:
        return self._interrupt_epoch

    # --- 합성만(미리 만드는 음원용)
    def synthesize_to_file(self, text: str, voice: str, path: str) -> None:
        import edge_tts

        async def synth() -> None:
            await edge_tts.Communicate(text, voice=voice, rate=self.rate).save(path)

        asyncio.run(synth())


_default: Optional[SpeechService] = None


def default_service() -> SpeechService:
    global _default
    if _default is None:
        _default = SpeechService()
    return _default


def reset_default_service(service: Optional[SpeechService] = None) -> None:
    global _default
    _default = service


def edge_tts_version() -> str:
    """기록용 Edge TTS 라이브러리 버전."""
    try:
        import edge_tts

        return getattr(edge_tts, "__version__", "unknown")
    except ImportError:
        return "unknown"


def speak_text(tts, text: str) -> bool:
    """없어도 글자로 진행할 수 있는 음성. 실패해도 예외를 올리지 않는다. 말했으면 True."""
    try:
        tts.speak(text)
        return True
    except Exception:  # noqa: BLE001
        return False
