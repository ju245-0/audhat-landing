from speech.tts import TextToSpeech


class FallbackTTS(TextToSpeech):
    """기본 TTS(Edge, 인터넷 필요)가 실패하면 보조 TTS(오프라인)로 바꿔 말한다.

    Edge 서버가 403 등으로 거부하면 활동이 소리 없이 멈추던 문제 대응. 한 번 실패하면 이후에는 곧바로
    보조 엔진을 쓴다(매번 기다리지 않도록). 둘 다 실패하면 예외를 그대로 올린다.
    """

    def __init__(self, primary: TextToSpeech, fallback_factory):
        self.primary = primary
        self._fallback_factory = fallback_factory
        self._fallback = None
        self.primary_failed = False
        self.last_error: str | None = None

    def speak(self, text: str) -> None:
        if not self.primary_failed:
            try:
                self.primary.speak(text)
                return
            except Exception as error:  # noqa: BLE001
                self.primary_failed = True
                self.last_error = f"{type(error).__name__}: {error}"
        if self._fallback is None:
            self._fallback = self._fallback_factory()
        self._fallback.speak(text)


def make_default_tts(voice: str | None = None, rate: str | None = None):
    """앱 기본 TTS(공통 TTS 모듈의 시스템 음성). voice를 주면 그 음성으로 말하는 view를 돌려준다.
    Edge가 막히면 오프라인 한국어 음성으로 바뀌는 대체 동작은 공통 모듈(speech/service.py)이 맡는다."""
    from speech.service import default_service

    service = default_service()
    return service.voice_view(voice) if voice else service.view("system")


def speak_guide(tts, text: str) -> bool:
    """활동 시작 안내처럼 '없어도 글자로 진행할 수 있는' 음성. 실패해도 예외를 올리지 않는다(화면 글자로 계속 진행). 말했으면 True."""
    try:
        tts.speak(text)
        return True
    except Exception:  # noqa: BLE001
        return False
