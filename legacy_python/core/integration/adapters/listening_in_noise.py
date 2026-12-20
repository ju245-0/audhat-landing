"""listening_in_noise(소음 속 듣기) 어댑터. 기억하고 답변하기의 창·흐름·채점 입출력을 그대로 쓰고 다음만 바꾼다:
 - 문제은행: 샘플 지문(구어체). 전체 지문 은행은 Phase 3 검토 뒤에 연결한다.
 - 지문 음성: 지문 목소리로 만든 소리에 소음(babble)을 섞어 재생한다. 소음 수준(화자 수, SNR)은 난이도 레벨표가 정한다.
 - 채점: 변경 전 값(pre_change)과 다른 정보(cross_info) 오류 유형을 덧붙인다.
 - 기록: activity_id = listening_in_noise, 소음 정보(화자 수, SNR 목표/측정값, seed, 쓴 소음 문장)를 원자료로 남긴다.
"""
from __future__ import annotations

from core import difficulty
from core.data_root import DATA_ROOT
from core.integration.adapters.recall_answer import RecallAnswerRunner
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry

ACTIVITY_ID = "listening_in_noise"


def noise_level() -> dict:
    """지금 쓰는 소음 수준(난이도 설정: 레벨이면 레벨표, 아니면 기본 BABBLE 값)."""
    from activities.listening_in_noise import config

    snap = difficulty.snapshot(ACTIVITY_ID)
    params = snap.get("params") or {}
    return {"talkers": int(params.get("talkers", config.BABBLE["talkers"])), "snr_db": float(params.get("snr_db", config.BABBLE["snr_db"])),
            "level": snap.get("level")}


def sample_bank():
    from activities.listening_in_noise import scoring as lin_scoring
    from activities.recall_answer.schema import QuestionBank

    stories, questions = lin_scoring.load_bank()
    return QuestionBank(stories, questions)


class ListeningInNoiseRunner(RecallAnswerRunner):
    ACTIVITY_ID = ACTIVITY_ID

    def __init__(self, plan, services, *, noisy_tts=None, clip_store=None, **kwargs):
        self._noisy_tts_override = noisy_tts
        self._clip_store = clip_store
        self.noisy_tts = None
        kwargs.setdefault("question_bank", sample_bank())
        super().__init__(plan, services, **kwargs)

    def _make_window(self, plan, services, sessions_dir, stories_per_block, question_bank):
        from activities.clip_store import ClipStore
        from activities.listening_in_noise import audio, scoring as lin_scoring
        from ui.recall_answer.recall_answer_window import RecallAnswerWindow

        level = noise_level()
        passages = {s.text: s.story_id for s in question_bank.stories}
        tts_texts = {s.text: s.difficulty_metadata.get("tts_text", s.text) for s in question_bank.stories}  # 새 지문은 음성용 문장(숫자 표기만 다름)이 따로 있다
        self.noisy_tts = self._noisy_tts_override or audio.NoisyPassageTTS(
            services.stimulus_tts("recall_story"), passages, self._clip_store or ClipStore(audio.AUDIO_DIR),
            level["talkers"], level["snr_db"], tts_texts=tts_texts)
        self.noise_level = level
        return RecallAnswerWindow(
            user_id=plan.user_id, session_id=self.session_id, dayindex=plan.day_index, tts=self.noisy_tts,
            sessions_dir=sessions_dir if sessions_dir is not None else DATA_ROOT / "listening_in_noise" / "sessions", integrated=True,
            blocks=plan.block_count, stories_per_block=stories_per_block, question_bank=question_bank,
            activity_id=ACTIVITY_ID, activity_name="소음 속 듣기", scorer=lin_scoring.score_result)

    def _settings_snapshot(self, records) -> dict:
        snapshot = super()._settings_snapshot(records)
        snapshot["noise"] = {**self.noise_level, "mixes": dict(getattr(self.noisy_tts, "mix_log", {}))}
        return snapshot

    def _decorate_trials(self, trials: list, records: list) -> list:
        mixes = getattr(self.noisy_tts, "mix_log", {})
        changed = {q.question_id: bool(q.difficulty_metadata.get("has_change")) for q in self._window.question_bank.questions}
        for trial in trials:
            trial.condition = {**trial.condition, "has_change": changed.get(trial.stimulus_id, False)}
            trial.detail = {**trial.detail, "has_change": changed.get(trial.stimulus_id, False)}
            story_id = trial.detail.get("story_id") or trial.condition.get("story_id")
            trial.difficulty_level = self.noise_level.get("level")
            trial.condition = {**trial.condition, "talkers": self.noise_level["talkers"], "snr_db": self.noise_level["snr_db"], "noise": mixes.get(story_id)}
            trial.detail = {**trial.detail, "noise": mixes.get(story_id)}
        return trials

    def _do_stop(self) -> None:
        if self.noisy_tts is not None and hasattr(self.noisy_tts, "stop"):
            self.noisy_tts.stop()
        super()._do_stop()


def register_listening_in_noise(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None, **runner_kwargs) -> None:
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table),
        lambda plan, services: ListeningInNoiseRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
