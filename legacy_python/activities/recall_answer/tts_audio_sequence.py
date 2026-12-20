import time
from collections.abc import Callable

from activities.recall_answer.clock import monotonic_seconds
from activities.recall_answer.audio import play_content_start_signal
from activities.recall_answer.config import (
    GAP_STORY_TO_QUESTION_MS,
    QUESTION_START_SIGNAL_HZ,
    STORY_START_SIGNAL_HZ,
)
from speech.tts import TextToSpeech


class RecallTTSAudioSequence:
    """Recall activity playback using the application's injected blocking TTS (지문·질문 음성).
    활동 안내문과 블록 보상은 하루 흐름(FlowHost)이 시스템 음성으로 재생한다."""

    def __init__(
        self,
        tts: TextToSpeech,
        *,
        clock: Callable[[], float] = monotonic_seconds,
        signal_player: Callable[[int, int], object] | None = None,
        wait: Callable[[float], None] = time.sleep,
    ):
        self.tts = tts
        self._clock = clock
        self._signal_player = signal_player
        self._wait = wait

    def play_story(self, story) -> None:
        self._play_start_signal(STORY_START_SIGNAL_HZ)
        self.tts.speak(story.text)

    def wait_story_question_gap(self) -> None:
        self._wait(GAP_STORY_TO_QUESTION_MS / 1000)

    def play_next_question(self) -> None:
        self.tts.speak("다음 질문입니다.")

    def play_question(self, question) -> float:
        self._play_start_signal(QUESTION_START_SIGNAL_HZ)
        self.tts.speak(question.question_text)
        return self._clock()

    def _play_start_signal(self, frequency_hz: int) -> None:
        play_content_start_signal(
            frequency_hz,
            signal_player=self._signal_player,
        )
