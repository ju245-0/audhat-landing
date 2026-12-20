from typing import Optional

from activities.dictation.config import compute_block_index
from activities.dictation.pipeline import run_trial
from activities.dictation.repository import save_session_summary, save_trial
from activities.dictation.schema import Sentence, TrialRecord
from activities.dictation.semantic import SemanticSimilarityJudge
from activities.dictation.session_ordering import build_balanced_session_order
from activities.dictation.timing import SessionTimer
from core.activity_base import Activity
from core.models import FunctionalDomain
from report.dictation_report import build_session_summary
from speech.streaming_stt import StreamingSpeechToText
from speech.tts import TextToSpeech


class DictationActivity(Activity):
    """받아 말하기: TTS 제시 -> 신호음 -> 실시간 스트리밍 캡처/VAD -> STT -> 원문 비교.

    저장 스키마(스펙 9)가 core.models.ActivityResult보다 훨씬 상세하므로,
    run()은 Activity 인터페이스의 기본 계약과 달리 list[TrialRecord]를 반환하고
    각 문항 결과는 activities.dictation.repository를 통해 즉시 저장된다.
    세션이 끝나면 세션 요약(SessionSummaryRecord)도 별도 파일로 저장한다.
    """

    name = "받아 말하기"
    domain = FunctionalDomain.MEMORY

    def __init__(
        self,
        tts: TextToSpeech,
        stt: StreamingSpeechToText,
        sentences: list[Sentence],
        session_id: str,
        user_id: str,
        semantic_judge: Optional[SemanticSimilarityJudge] = None,
    ):
        self.tts = tts
        self.stt = stt
        self.sentences = sentences
        self.session_id = session_id
        self.user_id = user_id
        self.semantic_judge = semantic_judge

    def run(self) -> list[TrialRecord]:
        ordered_sentences = build_balanced_session_order(self.sentences)
        session_timer = SessionTimer()
        trials: list[TrialRecord] = []

        for trial_index, sentence in enumerate(ordered_sentences, start=1):
            trial = run_trial(
                sentence=sentence,
                tts=self.tts,
                stt=self.stt,
                session_timer=session_timer,
                session_id=self.session_id,
                user_id=self.user_id,
                trial_index=trial_index,
                block_index=compute_block_index(trial_index),
                semantic_judge=self.semantic_judge,
            )
            save_trial(trial)
            trials.append(trial)

        if trials:
            save_session_summary(build_session_summary(self.session_id, self.user_id, trials))

        return trials
