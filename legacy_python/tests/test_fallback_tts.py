"""Edge TTS가 실패해도(403 등) 음성이 나오고 활동이 멈추지 않는다."""
from speech.fallback_tts import FallbackTTS


class Broken:
    def speak(self, text):
        raise RuntimeError("403")


class Rec:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


def test_falls_back_once_primary_fails_and_keeps_using_fallback():
    rec = Rec()
    tts = FallbackTTS(Broken(), lambda: rec)
    tts.speak("a")
    tts.speak("b")
    assert rec.spoken == ["a", "b"] and tts.primary_failed and "RuntimeError" in tts.last_error


def test_primary_is_used_when_it_works():
    primary, rec = Rec(), Rec()
    FallbackTTS(primary, lambda: rec).speak("a")
    assert primary.spoken == ["a"] and rec.spoken == []
