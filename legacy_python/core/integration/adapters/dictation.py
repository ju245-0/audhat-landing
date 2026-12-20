"""dictation(받아 말하기) 어댑터.

활동 코드는 그대로 두고 DictationUserWindow를 통합 모드(콜백 + batch_size)로 만들어 ActivityRunner로 감싼다.
채점·정렬·VAD는 건드리지 않는다. 결과 사본(result/trials/summary)만 data/{user}/{date}/dictation/ 에 저장한다.
"""
from __future__ import annotations

import dataclasses
import uuid
from datetime import datetime
from typing import Callable, Optional

from PyQt5.QtWidgets import QWidget

from activities.dictation import repository as dictation_repository
from activities.dictation.scoring import compute_sentence_meaning_score
from activities.dictation.schema import SessionSummaryRecord, TrialRecord
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import volume_for

ACTIVITY_ID = "dictation"
SCORING_VERSION = "dictation-v2"  # 활동 코드에 버전 문자열이 없어 통합 계층이 붙이는 이름(점수 규칙을 바꾸면 올린다)
CLOCK_SOURCE = "perf_counter"
_ERROR_PRIORITY = ("omission", "substitution", "insertion", "transposition")


# ---------------------------------------------------------------- 순수 매핑 함수

def word_match_rate(trial: TrialRecord) -> float:
    """D9: 원문 단어 중 정반응 비율(0~1). 기존 단어 단위 점수 규칙을 쓰되 상담가의 의미유사 등급은 쓰지 않는다."""
    errors = [dataclasses.replace(e, is_semantic_similar=None) for e in trial.word_level_errors]
    return compute_sentence_meaning_score(trial.sentence_word_count, errors)


def allocation_score(trials: list[TrialRecord]) -> float | None:
    if not trials:
        return None
    return sum(word_match_rate(t) for t in trials) / len(trials) * 100


def outcome_label(trial: TrialRecord) -> str:
    types = {e.error_type for e in trial.word_level_errors}
    if not types:
        return "correct"
    return next((t for t in _ERROR_PRIORITY if t in types), sorted(types)[0])


def _has_confidence(trial: TrialRecord) -> bool:
    return any(e.stt_confidence is not None for e in trial.word_level_errors)


def confidence_supported(trials: list[TrialRecord]) -> bool:
    """Qwen STT는 confidence를 주지 않으므로 오류가 하나도 없으면 지원 여부를 알 수 없다 -> 오류 기록으로만 판단."""
    return any(_has_confidence(t) for t in trials)


def to_common_trials(trials: list[TrialRecord], plan: ActivityPlan, supported: bool | None = None) -> list[CommonTrial]:
    supported = confidence_supported(trials) if supported is None else supported
    common = []
    for t in trials:
        common.append(CommonTrial(
            user_id=t.user_id, session_id=t.session_id, day_session_id=plan.day_session_id, activity_id=ACTIVITY_ID,
            trial_index=t.trial_index, block_index=t.block_index, item_index=None,
            stimulus_id=t.sentence_id, difficulty_level=t.sentence_difficulty_level,
            condition={"word_count": t.sentence_word_count, "difficulty_level": t.sentence_difficulty_level},
            stimulus_start_ms=t.session_elapsed_time_sec * 1000,  # 활동 내부 시계(perf_counter) 기준 세션 상대 시각
            stimulus_end_ms=None, signal_ms=None, response_start_ms=None, response_end_ms=None, key_events=None,
            score=t.sentence_meaning_score * 100, outcome_label=outcome_label(t),
            response_delay_sec=t.response_delay_sec, trial_duration_sec=t.trial_duration_sec,
            session_elapsed_sec=t.session_elapsed_time_sec,
            invalid=False, invalid_reason=None,
            low_confidence=(any(e.low_confidence for e in t.word_level_errors) if supported else None),
            analysis_failed=t.speech_start_timestamp is None,  # VAD가 발화를 잡지 못함
            scoring_version=SCORING_VERSION, detail=t.to_dict(),
        ))
    return common


def to_common_summary(summary: SessionSummaryRecord | None, trials: list[TrialRecord], plan: ActivityPlan,
                      quality: QualitySummary, settings_snapshot: dict) -> CommonSessionSummary:
    """기존 accuracy_mean은 score_mean(0~100)으로 매핑한다. 원본 요약 파일은 건드리지 않는다."""
    blocks = [CommonBlockSummary(b.block_index, b.accuracy_mean * 100, b.trial_count) for b in summary.blocks] if summary else []
    metrics = {}
    if summary:
        metrics = {
            "accuracy_variability_sd": summary.accuracy_variability_sd,
            "trial_duration_variability_sd": summary.trial_duration_variability_sd,
            "response_delay_stats": summary.response_delay_stats.to_dict(),
            "error_type_profile": summary.error_type_profile,
        }
    return CommonSessionSummary(ACTIVITY_ID, trials[0].session_id if trials else "", plan.user_id, blocks, metrics,
                                quality, settings_snapshot)


def build_quality(trials: list[TrialRecord]) -> QualitySummary:
    supported = confidence_supported(trials)
    warnings = [] if supported else ["이 세션은 confidence를 지원하지 않아 신뢰도 배지를 표시할 수 없습니다"]
    return QualitySummary(
        total_trials=len(trials), invalid_trials=0,
        low_confidence_trials=(sum(1 for t in trials if any(e.low_confidence for e in t.word_level_errors)) if supported else None),
        analysis_failures=sum(1 for t in trials if t.speech_start_timestamp is None), warnings=warnings,
    )


# ---------------------------------------------------------------- Runner

class DictationRunner(ActivityRunner):
    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None,
                 sessions_dir=None, now: Callable[[], datetime] = datetime.now):
        super().__init__(plan)
        services.require("tts", "stt")
        self.services = services
        self.store = store or IntegrationStore()
        self._sessions_dir = sessions_dir
        self._now = now
        self.volume = volume_for(ACTIVITY_ID)
        self.batch_size = plan.trials_per_block or self.volume.items_per_block
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.stop_errors: list[str] = []
        self.result: ActivitySessionResult | None = None
        from ui.dictation_user_window import DictationUserWindow

        self._window = DictationUserWindow(
            tts=services.stimulus_tts("dictation_sentence"), stt=services.stt, user_id=plan.user_id, session_id=self.session_id,
            block_count=plan.block_count, on_session_completed=self._on_completed, batch_size=self.batch_size,
        )
        self._started_wall = now()
        self.connect_flow(self._window)
        self.planned_items = self._window.planned_trials  # 문제은행에 문장이 모자라면 있는 만큼만 출제한다

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        # 시작 화면과 안내문은 하루 흐름(FlowHost)이 보여 주고, 활동 본체는 begin()으로 시작한다. started_at은 이 호출 시각이다.
        self._started_wall = self._now()

    def _repo_kwargs(self) -> dict:
        return {"base_dir": self._sessions_dir} if self._sessions_dir is not None else {}

    def _settings_snapshot(self) -> dict:
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({"volume": self.plan_volume(self.volume), "planned_items": self.planned_items, "batch_size": self.batch_size,
                         "block_count": self.plan.block_count, "clock_source": CLOCK_SOURCE})
        return snapshot

    def _on_completed(self, trials: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish(list(trials), status="completed")

    def _finish(self, trials: list[TrialRecord], status: str) -> None:
        ended = self._now()
        started = self._started_wall  # 어댑터가 start()를 호출한 시각(안내 음성 포함). 활동 코드는 수정하지 않는다.
        supported = confidence_supported(trials)
        quality = build_quality(trials)
        snapshot = self._settings_snapshot()
        summary_record = None
        if trials:
            try:
                summary_record = dictation_repository.load_session_summary(self.session_id, **self._repo_kwargs())
            except Exception:
                summary_record = None
            if summary_record is None:
                from report.dictation_report import build_session_summary

                summary_record = build_session_summary(self.session_id, self.plan.user_id, trials)
        common_trials = to_common_trials(trials, self.plan, supported)
        completed_blocks = len({t.block_index for t in trials}) if status == "completed" else len(trials) // self.batch_size
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id,
            user_id=self.plan.user_id, status=status, planned_blocks=self.plan.block_count,
            completed_blocks=completed_blocks, started_at=started.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - started).total_seconds()),
            allocation_score=allocation_score(trials), allocation_score_basis="word_match_rate", quality=quality,
            trials_path=None, summary_path=None, settings_snapshot=snapshot, scoring_version=SCORING_VERSION,
        )
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path = str(folder / "trials.json")
        result.summary_path = str(folder / "summary.json")
        self.store.save_activity_result(
            session_date, result, common_trials,
            to_common_summary(summary_record, trials, self.plan, quality, snapshot) if trials else None,
        )
        self._save_scoring(session_date, trials)
        self.result = result
        if status == "completed":
            self.emit_finished(result)
        else:
            self.emit_aborted("stopped before completion")

    def _save_scoring(self, session_date: str, trials) -> None:
        """새 채점 체계의 원자료·자동 분류 기록(scoring.json). 실패해도 흐름을 막지 않는다."""
        from core.scoring.hook import save_session_scoring
        from core.scoring.raw import repeat_raw

        try:
            raw = repeat_raw(trials)
        except Exception as error:  # noqa: BLE001
            self.__dict__.setdefault("scoring_errors", []).append(f"dictation: raw not built ({error})")
            return
        save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=None)  # 문장은 실시간 TTS라 음원 팩이 없다

    def _do_stop(self) -> None:
        window_stopped = self._window.stop_session(int(integration_config.STOP_WAIT_SECONDS * 1000))
        if not window_stopped:
            self.stop_errors.append(f"dictation worker did not stop within {integration_config.STOP_WAIT_SECONDS}s")
        if not self._ended and self._started:
            try:
                trials = dictation_repository.load_session_trials(self.session_id, **self._repo_kwargs())
            except Exception:
                trials = []
            self._finish(trials, status="partial" if trials else "aborted")


def register_dictation(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None,
                       **runner_kwargs) -> None:
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table),
        lambda plan, services: DictationRunner(plan, services, **runner_kwargs),
        report_adapter,
    )
