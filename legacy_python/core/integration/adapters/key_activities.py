"""시간표 기반 키 활동 2개(청기백기 cheongbaek_flags, 모양 방향 바꾸기 shape_direction_switch)의 어댑터.

두 활동은 같은 러너(KeyScriptRunner)와 같은 창(ScriptedWindow)을 쓰고 활동별 세션 객체와 요약 함수만 다르다.
시행 단위 원자료(자극 시각, 반응 시각, 누른 키, 정답, 오류 유형, 난이도 레벨, 연습 여부)를 trials.json의 detail에 모두 남긴다.
연습 시행은 공통 기록과 모든 점수에서 제외하고 활동 자체 기록(practice)에만 둔다.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Callable

from PyQt5.QtWidgets import QLabel, QWidget

from core import difficulty
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import volume_for

CLOCK_SOURCE = "perf_counter_ms_script_relative"


@dataclass(frozen=True)
class Spec:
    activity_id: str
    display_name: str
    scoring_version: str
    make_session: Callable  # (plan, volume, params, level) -> 세션 객체
    summarize: Callable  # (records) -> 지표 dict
    audio_dir_name: str
    onset_key: str  # 기록의 자극 시작 시각 키


def main_records(records: list[dict]) -> list[dict]:
    return [r for r in records if not r.get("practice")]


def valid_records(records: list[dict]) -> list[dict]:
    return [r for r in main_records(records) if r.get("value") != "skip"]


def allocation_score(records: list[dict]) -> float | None:
    valid = valid_records(records)
    return None if not valid else 100.0 * sum(1 for r in valid if r["result"] == "COR") / len(valid)


def practice_trials(practice: list[dict], plan: ActivityPlan, spec: Spec, session_id: str, level: int | None) -> list[CommonTrial]:
    """연습 시행: 점수·통계에서 빠지도록 무효 문항(사유 '연습')으로 저장하고, 상담가 문항 목록에는 '연습'으로 보인다. 번호는 음수(연습 1 = -1)."""
    out = []
    for n, r in enumerate(practice, start=1):
        presses = r.get("press_times_ms") or []
        out.append(CommonTrial(
            user_id=plan.user_id, session_id=session_id, day_session_id=plan.day_session_id, activity_id=spec.activity_id, trial_index=-n, block_index=0,
            item_index=r.get("index"), stimulus_id=r.get("item_id") or r.get("stimulus"), difficulty_level=level,
            condition={"practice": True, "phase": r.get("phase")}, stimulus_start_ms=r.get(spec.onset_key),
            response_start_ms=presses[0] if presses else None, response_end_ms=presses[-1] if presses else None, score=None, outcome_label="practice",
            invalid=True, invalid_reason="연습", scoring_version=spec.scoring_version, detail={**dict(r), "practice": True}))
    return out


def to_common_trials(records: list[dict], plan: ActivityPlan, spec: Spec, session_id: str, level: int | None) -> list[CommonTrial]:
    out = []
    for n, r in enumerate(main_records(records), start=1):
        skipped = r.get("value") == "skip"
        presses = r.get("press_times_ms") or []
        pressed = r.get("pressed")
        pressed = [pressed] if isinstance(pressed, str) else (pressed or [])
        onset = r.get(spec.onset_key)
        out.append(CommonTrial(
            user_id=plan.user_id, session_id=session_id, day_session_id=plan.day_session_id, activity_id=spec.activity_id,
            trial_index=n, block_index=r.get("block", 1), item_index=r.get("index"), stimulus_id=r.get("item_id") or r.get("stimulus"),
            difficulty_level=level, condition={"kind": r.get("kind"), "rule": r.get("rule"), "cue_type": r.get("cue_type"),
                                              "position": r.get("position"), "practice": False, "params": r.get("params")},
            stimulus_start_ms=onset, stimulus_end_ms=None, signal_ms=None,
            response_start_ms=presses[0] if presses else None, response_end_ms=presses[-1] if presses else None,
            key_events=[{"key": k, "event": "press", "t_ms": t} for k, t in zip(pressed, presses)] or None,
            score=None if skipped else (100.0 if r.get("result") == "COR" else 0.0), outcome_label="invalid" if skipped else r.get("result"),
            response_delay_sec=None if r.get("rt_ms") is None else r["rt_ms"] / 1000, invalid=skipped,
            invalid_reason="skip" if skipped else None, scoring_version=spec.scoring_version, detail=dict(r),
        ))
    return out


def build_quality(records: list[dict]) -> QualitySummary:
    main = main_records(records)
    warnings = []
    estimated = sum(1 for r in main if r.get("decision_source") == "estimate")
    if estimated:
        warnings.append(f"결정점이 음절 비례 추정값인 시행 {estimated}개: 결정점 기준 반응시간은 참고용")
    return QualitySummary(total_trials=len(main), invalid_trials=sum(1 for r in main if r.get("value") == "skip"),
                          low_confidence_trials=estimated, analysis_failures=0, warnings=warnings)


def to_common_summary(records: list[dict], plan: ActivityPlan, spec: Spec, session_id: str, quality: QualitySummary, snapshot: dict) -> CommonSessionSummary:
    valid = valid_records(records)
    blocks = []
    for b in sorted({r["block"] for r in valid}):
        group = [r for r in valid if r["block"] == b]
        blocks.append(CommonBlockSummary(b, 100.0 * sum(1 for r in group if r["result"] == "COR") / len(group), len(group),
                                         {"accuracy": sum(1 for r in group if r["result"] == "COR") / len(group)}))
    metrics = spec.summarize(valid) if valid else {}
    return CommonSessionSummary(spec.activity_id, session_id, plan.user_id, blocks, metrics, quality, snapshot)


class KeyScriptRunner(ActivityRunner):
    shows_input_dot = True

    def __init__(self, spec: Spec, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, sessions_dir=None,
                 now: Callable[[], datetime] = datetime.now, volume_table: dict | None = None, clip_store=None, player=None,
                 session=None, window_factory=None):
        super().__init__(plan)
        self.spec = spec
        self.volume = volume_for(spec.activity_id, volume_table)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        snap = difficulty.snapshot(spec.activity_id)
        self.level = snap.get("level")
        params = snap.get("params") or difficulty.level_params(spec.activity_id, integration_config_default_level())
        per_block = plan.trials_per_block or self.volume.items_per_block
        self.session = session or spec.make_session(plan, per_block, params, self.level)
        if clip_store is None:
            from activities.clip_store import ClipStore
            from core.data_root import REPO_ROOT

            clip_store = ClipStore(REPO_ROOT / "data" / spec.audio_dir_name / "audio")
        if player is None and window_factory is None:
            from activities.voice_reaction.audio_player import AudioPlayer

            player = AudioPlayer()
        from ui.new_activities.scripted_window import ScriptedWindow

        self._window = (window_factory or ScriptedWindow)(self.session, clip_store, player, spec.display_name)
        self._window.session_aborted.connect(self._on_window_aborted)
        self._window.activity_completed.connect(self._on_completed)
        self.connect_flow(self._window)
        self.planned_items = self.session.planned_items

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()

    # ------------------------------------------------------------ 결과
    def _settings_snapshot(self) -> dict:
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "volume": self.plan_volume(self.volume), "planned_items": self.planned_items, "block_count": self.plan.block_count,
            "items_per_block": self.plan.trials_per_block or self.volume.items_per_block, "clock_source": CLOCK_SOURCE,
            "level_params": self.session.params, "practice_trials": len(self._window.practice_records),
        })
        return snapshot

    def _on_completed(self, records: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish(list(records), "completed")

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        records = list(self._window.records)
        self._finish(records, "partial" if valid_records(records) else "aborted", reason)

    def _finish(self, records: list, status: str, reason: str | None = None) -> None:
        spec = self.spec
        ended = self._now()
        quality = build_quality(records)
        snapshot = self._settings_snapshot()
        valid = valid_records(records)
        per_block = self.plan.trials_per_block or self.volume.items_per_block
        full_blocks = {b for b in {r["block"] for r in valid} if sum(1 for r in valid if r["block"] == b) == per_block}
        result = ActivitySessionResult(
            activity_id=spec.activity_id, session_id=self.session_id, day_session_id=self.plan.day_session_id, user_id=self.plan.user_id,
            status=status, planned_blocks=self.plan.block_count, completed_blocks=len(full_blocks), started_at=self._started_wall.isoformat(),
            ended_at=ended.isoformat(), duration_sec=max(0.0, (ended - self._started_wall).total_seconds()),
            allocation_score=allocation_score(records), allocation_score_basis=build_manifest(spec.activity_id).allocation_score_spec["basis"],
            quality=quality, trials_path=None, summary_path=None, settings_snapshot=snapshot, scoring_version=spec.scoring_version,
        )
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, spec.activity_id, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        self.store.save_activity_result(
            session_date, result, practice_trials(self._window.practice_records, self.plan, spec, self.session_id, self.level)
            + to_common_trials(records, self.plan, spec, self.session_id, self.level),
            to_common_summary(records, self.plan, spec, self.session_id, quality, snapshot) if valid else None)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(valid)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _build_result_panel(self, valid: list[dict]) -> QWidget:
        """결과 공개 단계에서만 보인다. 점수보다 원자료 건수를 먼저 보여 준다."""
        counts: dict[str, int] = {}
        for r in valid:
            counts[r["result"]] = counts.get(r["result"], 0) + 1
        lines = [f"{self.spec.display_name}: 시행 {len(valid)}개"] + [f"{code}: {n}개" for code, n in sorted(counts.items())]
        panel = QLabel("\n".join(lines))
        from ui.typography import set_font

        set_font(panel, "body")
        return panel

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session()
        if not self._ended and self._started:
            records = list(self._window.records)
            self._finish(records, "partial" if valid_records(records) else "aborted", "stopped before completion")


def integration_config_default_level() -> int:
    return 1


# ---------------------------------------------------------------- 활동별 설정

def _cb_session(plan, per_block, params, level):
    from activities.cheongbaek_flags.session import CheongbaekSession

    return CheongbaekSession(plan.block_count, per_block, params, level=level)


def _cb_summary(valid):
    from activities.cheongbaek_flags import scoring

    return scoring.summarize(valid, sum(len(r.get("stream_extra") or []) for r in valid))


def _sds_session(plan, per_block, params, level):
    from activities.shape_direction_switch.session import ShapeSwitchSession

    return ShapeSwitchSession(plan.block_count, per_block, params, level=level)


def _sds_summary(valid):
    from activities.shape_direction_switch import scoring

    return scoring.summarize(valid)


def specs() -> dict[str, Spec]:
    from activities.cheongbaek_flags import config as cb
    from activities.shape_direction_switch import config as sds

    return {
        cb.ACTIVITY_ID: Spec(cb.ACTIVITY_ID, cb.DISPLAY_NAME, cb.SCORING_VERSION, _cb_session, _cb_summary, cb.AUDIO_DIR_NAME, "onset_ms"),
        sds.ACTIVITY_ID: Spec(sds.ACTIVITY_ID, sds.DISPLAY_NAME, sds.SCORING_VERSION, _sds_session, _sds_summary, sds.AUDIO_DIR_NAME, "stim_onset_ms"),
    }


def register_key_activities(registry: ActivityRegistry, volume_table: dict | None = None, report_adapters=None, **runner_kwargs) -> None:
    """report_adapters: {활동 id: 상담가 어댑터}(하나만 주면 모두에 같은 어댑터)."""
    for activity_id, spec in specs().items():
        adapter = report_adapters.get(activity_id) if isinstance(report_adapters, dict) else report_adapters
        registry.register(
            build_manifest(activity_id, volume_table),
            lambda plan, services, spec=spec: KeyScriptRunner(spec, plan, services, volume_table=volume_table, **runner_kwargs),
            adapter,
        )
