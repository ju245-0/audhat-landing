"""통합 테스트 공용 도우미(테스트 파일 아님): dictation 하드웨어 대체."""
from datetime import datetime

from activities.dictation import repository as dictation_repository
from activities.dictation.schema import CounselorReview, TrialRecord
from ui.dictation_session_worker import DictationSessionWorker


def fake_trial(sentence, trial_index, block_index, session_id, user_id, errors=()):
    return TrialRecord(
        session_id=session_id, user_id=user_id, sentence_id=sentence.sentence_id, trial_index=trial_index,
        sentence_word_count=sentence.word_count, sentence_difficulty_level=sentence.difficulty_level,
        block_index=block_index, session_elapsed_time_sec=10.0 * trial_index, trial_duration_sec=8.0,
        signal_timestamp=datetime(2026, 10, 8, 10, 0, trial_index).isoformat(),
        speech_start_timestamp=datetime(2026, 10, 8, 10, 0, trial_index).isoformat(), response_delay_sec=1.5,
        original_text=sentence.text, stt_text=sentence.text, word_level_errors=list(errors),
        sentence_meaning_score=1.0, order_accuracy_score=1.0, counselor_review=CounselorReview(),
    )


def install_fake_dictation(monkeypatch, tmp_path):
    """마이크/STT/TTS 없이 워커를 호출 스레드에서 동기 실행한다. (calls, sessions_dir)를 돌려준다."""
    sessions = tmp_path / "activity_sessions"
    calls = {"run_trial": [], "checkpoints": []}

    def fake_run_trial(sentence, tts, stt, session_timer, session_id, user_id, trial_index, block_index, **kwargs):
        calls["run_trial"].append((trial_index, block_index))
        return fake_trial(sentence, trial_index, block_index, session_id, user_id)

    monkeypatch.setattr("ui.dictation_session_worker.run_trial", fake_run_trial)
    monkeypatch.setattr("ui.dictation_session_worker.save_trial", lambda trial: dictation_repository.save_trial(trial, sessions))
    monkeypatch.setattr("ui.dictation_session_worker.save_session_summary",
                        lambda summary: dictation_repository.save_session_summary(summary, sessions))

    def sync_start(self):
        self.block_checkpoint.connect(lambda done, total: (calls["checkpoints"].append((done, total)), self.continue_after_checkpoint()))
        self.run()

    monkeypatch.setattr(DictationSessionWorker, "start", sync_start)
    return calls, sessions
