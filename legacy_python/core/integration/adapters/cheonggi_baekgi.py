"""cheonggi_baekgi(지시키 누르기) 어댑터.

활동 코드는 그대로 두고 CheonggiBaekgiWindow를 통합 모드(콜백 + blocks/items_per_block 인자)로 만들어 ActivityRunner로 감싼다.
연습 trial은 공통 기록과 통계에서 제외하고(활동 자체 저장소에는 그대로 있음) 문항 수에도 넣지 않는다.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Callable

from PyQt5.QtWidgets import QWidget

from activities.cheonggi_baekgi import config as activity_config
from activities.cheonggi_baekgi.items import parse_dsl
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session
from core import keypad
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import VolumeError, volume_for

ACTIVITY_ID = "cheonggi_baekgi"
CLOCK_SOURCE = "perf_counter_ns"
SPACE = "␣"


# ---------------------------------------------------------------- 순수 매핑/점수

def main_records(records) -> list:
    """연습은 집계에서 제외한다(is_practice). invalid는 따로 센다."""
    return [r for r in records if not r.is_practice]


def valid_main_records(records) -> list:
    return [r for r in main_records(records) if not r.invalid]


def _label_name(label: str) -> str:
    return label.split(":", 1)[1] if ":" in label else label


def false_alarm_count(record) -> int:
    """오경보: 해서는 안 되는 부정 지시에서 키를 누른 횟수(Negation violation) + 부정 지시 구간의 다른 입력(Insertion)."""
    if not record.aligned or not record.labels:
        return 0
    instructions = parse_dsl(record.dsl).instructions
    count = 0
    for label in record.labels:
        if ":" not in label or label.startswith("T:"):
            continue
        k, name = label.split(":", 1)
        index = int(k) - 1
        if name == "Negation violation" or (name == "Insertion" and 0 <= index < len(instructions) and instructions[index].neg):
            count += 1
    return count


def alignment_failure_rate(records) -> float | None:
    valid = valid_main_records(records)
    if not valid:
        return None
    return sum(1 for r in valid if r.alignment_failed) / len(valid)


def allocation_score(records, threshold: float | None = None) -> float | None:
    """문항 정답률 = 100 x 정답 문항 수 / 전체 문항 수(연습·예제·무효 문항 제외). 문항은 누른 키 순서가 정답 키 순서와 정확히 같을 때만 정답이다.
    threshold는 이전 호출 호환용으로만 받는다(정렬 실패로 점수를 비우지 않는다)."""
    valid = valid_main_records(records)
    if not valid:
        return None
    return 100.0 * sum(1 for r in valid if r.trial_accuracy) / len(valid)


def trial_score(record) -> float | None:
    """trial 점수 = 100 x 정답 지시 수 / 지시 수. 정렬 실패는 null."""
    if record.invalid or not record.aligned or not record.instruction_correct:
        return None
    return 100.0 * sum(1 for ok in record.instruction_correct if ok) / record.num_actions


def outcome_label(record) -> str:
    if record.invalid:
        return "invalid"
    if record.trial_accuracy:
        return "correct"
    if "T:No response" in record.labels:
        return "no_response"
    if record.alignment_failed:
        return "alignment_failed"
    for label in record.labels:
        if not label.startswith("T:"):
            return _label_name(label).lower().replace(" ", "_")
    return _label_name(record.labels[0]).lower().replace(" ", "_") if record.labels else "incorrect"


def to_common_trials(records, plan: ActivityPlan, low_confidence: bool | None = None) -> list[CommonTrial]:
    main = main_records(records)
    base = next((r.audio_onset_ms for r in main if r.audio_onset_ms is not None), 0.0)  # 활동 내부 시계(perf_counter) 기준
    common = []
    for index, r in enumerate(main, start=1):
        invalid = r.invalid
        item = parse_dsl(r.dsl)
        presses = [e["t_ms"] for e in r.key_events if e["event"] == "press" and e["key"] in ("F", "J")]  # 활동 내부 표기(F=t, J=s)

        def rel(value):
            return None if value is None else value - base

        common.append(CommonTrial(
            user_id=r.userid, session_id=r.sessionid, day_session_id=plan.day_session_id, activity_id=ACTIVITY_ID,
            trial_index=index, block_index=r.blockindex, item_index=None, stimulus_id=r.item_id, difficulty_level=None,
            condition={"num_actions": r.num_actions, "num_negations": r.num_negations, "num_keypresses": r.num_keypresses,
                       "sequence_length": r.sequence_length, "structure": item.structure, "is_practice": False},
            stimulus_start_ms=rel(r.audio_onset_ms), stimulus_end_ms=rel(r.audio_offset_ms), signal_ms=None,
            response_start_ms=rel(presses[0]) if presses else None, response_end_ms=rel(presses[-1]) if presses else None,
            key_events=[{"key": keypad.INTERNAL_TO_LOGICAL.get(e["key"], e["key"]), "event": e["event"], "t_ms": e["t_ms"] - base} for e in r.key_events],  # [v2] 기록에는 논리 키(F → t, J → s)
            score=trial_score(r), outcome_label=outcome_label(r),
            response_delay_sec=None if r.first_rt_onset_ms is None else r.first_rt_onset_ms / 1000,
            trial_duration_sec=(None if r.trial_end_ms is None or r.audio_onset_ms is None
                                else (r.trial_end_ms - r.audio_onset_ms) / 1000),
            session_elapsed_sec=None if r.audio_onset_ms is None else (r.audio_onset_ms - base) / 1000,
            invalid=invalid, invalid_reason=r.invalid_reason,
            low_confidence=None if invalid else low_confidence, analysis_failed=bool(r.alignment_failed),
            scoring_version=r.scoring_version,
            detail={
                "dsl": r.dsl, "clauses": r.clauses, "target_events": r.target_events, "response_events": r.response_events,
                "target_keys": r.target_keys, "response_keys": r.response_keys, "aligned": r.aligned,
                "instruction_correct": r.instruction_correct, "negation_correct": r.negation_correct, "labels": r.labels,
                "trial_accuracy": r.trial_accuracy, "trial_accuracy_keys": r.trial_accuracy_keys,
                "trial_responded": r.trial_responded, "sequence_accuracy": r.sequence_accuracy,
                "delimiter_accuracy": r.delimiter_accuracy, "space_count_ok": r.space_count_ok,
                "first_rt_onset_ms": r.first_rt_onset_ms, "first_rt_offset_ms": r.first_rt_offset_ms,
                "completion_time_ms": r.completion_time_ms, "early_response": r.early_response,
                "rt_clause_onset_ms": r.rt_clause_onset_ms, "rt_clause_offset_ms": r.rt_clause_offset_ms,
                "key_phase": r.key_phase, "violation_timing": r.violation_timing,  # 탐색 지표: 저장만 하고 화면에 표시하지 않는다
                "space_latency_ms": r.space_latency_ms, "iki": r.iki,  # 탐색 지표: 저장만
                "end_reason": r.end_reason, "autorepeat_ignored": r.autorepeat_ignored,
                "other_key_presses": r.other_key_presses, "pre_onset_key_presses": r.pre_onset_key_presses,
                "audio_ok": r.audio_ok, "input_ok": r.input_ok, "config_snapshot_id": r.config_snapshot_id,
                "audio_onset_ms": r.audio_onset_ms, "audio_offset_ms": r.audio_offset_ms, "trial_end_ms": r.trial_end_ms,
            },
        ))
    return common


def invalid_reason_counts(records) -> dict[str, int]:
    counts: dict[str, int] = {}
    for r in main_records(records):
        if r.invalid:
            key = (r.invalid_reason or "unknown").split(":", 1)[0]
            counts[key] = counts.get(key, 0) + 1
    return counts


def build_quality(records, timing_unverified: bool = True, bluetooth: bool | None = None) -> QualitySummary:
    main = main_records(records)
    valid = [r for r in main if not r.invalid]
    warnings: list[str] = []
    rate = alignment_failure_rate(records)
    if rate is not None and rate > integration_config.CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD:
        warnings.append("정렬 실패율이 높아 지시 단위 지표와 배분용 점수는 해석하기 어려움")
    if valid and sum(1 for r in valid if r.trial_responded) / len(valid) < integration_config.CHEONGGI_LOW_RESPONSE_WARN_RATIO:
        warnings.append("응답률이 낮아 아래 지표를 해석하기 어려움")
    noisy = sum(1 for r in valid if r.pre_onset_key_presses or r.other_key_presses or r.autorepeat_ignored)
    if valid and noisy / len(valid) >= integration_config.CHEONGGI_KEY_NOISE_WARN_RATIO:
        warnings.append("시작 전 입력, 그 외 키 입력, 자동 반복 입력이 많이 관찰됨")
    for reason, count in invalid_reason_counts(records).items():
        warnings.append(f"무효 처리 {count}개({reason})")
    if timing_unverified:
        warnings.append("지시 구간 시각이 검증되지 않아 지시별 반응시간은 참고용")
    if bluetooth:
        warnings.append("블루투스 출력으로 추정되어 오디오 지연이 반응시간에 섞였을 수 있음")
    low = len(valid) if (timing_unverified or bluetooth) else 0
    return QualitySummary(total_trials=len(main), invalid_trials=len(main) - len(valid), low_confidence_trials=low,
                          analysis_failures=sum(1 for r in valid if r.alignment_failed), warnings=warnings)


def to_common_summary(records, plan: ActivityPlan, quality: QualitySummary, snapshot: dict) -> CommonSessionSummary:
    valid = valid_main_records(records)
    blocks = []
    for block_index in sorted({r.blockindex for r in valid}):
        group = [r for r in valid if r.blockindex == block_index]
        scores = [s for s in (trial_score(r) for r in group) if s is not None]
        blocks.append(CommonBlockSummary(block_index, sum(scores) / len(scores) if scores else None, len(group),
                                         {"trial_accuracy": sum(1 for r in group if r.trial_accuracy) / len(group)}))
    metrics = aggregate_session(main_records(records), ScoringConfig.from_config()) if valid else {}
    metrics = {**metrics, "alignment_failure_rate": alignment_failure_rate(records)}
    return CommonSessionSummary(ACTIVITY_ID, records[0].sessionid if records else "", plan.user_id, blocks, metrics,
                                quality, snapshot)


# ---------------------------------------------------------------- Runner

class CheonggiBaekgiRunner(ActivityRunner):
    shows_input_dot = True  # F/J/Space 키 반응을 입력하는 활동

    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, sessions_dir=None,
                 now: Callable[[], datetime] = datetime.now, volume_table: dict | None = None,
                 window_kwargs: dict | None = None):
        super().__init__(plan)
        services.require("tts")
        self.volume = volume_for(ACTIVITY_ID, volume_table)
        if self.volume.practice_items != len(activity_config.PRACTICE_ITEMS):
            raise VolumeError(
                f"cheonggi_baekgi practice_items must be {len(activity_config.PRACTICE_ITEMS)} (the fixed practice items); "
                f"got {self.volume.practice_items}")
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        from ui.cheonggi_baekgi.cheonggi_baekgi_window import CheonggiBaekgiWindow

        kwargs = dict(window_kwargs or {})
        if sessions_dir is not None:
            kwargs.setdefault("sessions_dir", sessions_dir)
        snapshot = plan.settings_snapshot or {}
        mode = "demo" if snapshot.get("demo_mode") else ("test" if snapshot.get("test_mode") else "daily")
        kwargs.setdefault("example", bool(integration_config.CHEONGGI_EXAMPLE.get(mode, False)))  # 모드별 예제(기본: 시연 모드만)
        tts = services.stimulus_tts("cheonggi_example") if kwargs["example"] else services.tts
        self._window = CheonggiBaekgiWindow(
            tts=tts, user_id=plan.user_id, session_id=self.session_id, dayindex=plan.day_index,
            on_session_completed=self._on_completed, blocks=plan.block_count,
            items_per_block=plan.trials_per_block or self.volume.items_per_block, **kwargs)
        self._window.session_aborted.connect(self._on_window_aborted)
        self.connect_flow(self._window)
        self.planned_items = self._window.planned_trials

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()  # started_at = start() 호출 시각

    # ------------------------------------------------------------ 결과 만들기
    def _timing_unverified(self) -> bool:
        return self._window.manifest.get("timing_quality") == "unverified"

    def _settings_snapshot(self) -> dict:
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "volume": self.plan_volume(self.volume), "planned_items": self.planned_items, "block_count": self.plan.block_count,
            "items_per_block": self._window.items_per_block,
            "practice_items": sum(1 for item in self._window.plan if item.is_practice and not item.is_example),
            "clock_source": CLOCK_SOURCE, "seed": self._window.seed,
            "timing_quality": self._window.manifest.get("timing_quality"),
            "manifest_hash": self._window.manifest.get("manifest_hash"),
            "output_bluetooth_guess": self._window.controller.output_bluetooth_guess,
        })
        return snapshot

    def _on_completed(self, records: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish(list(records), "completed")

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        records = list(self._window.controller.records)
        self._finish(records, "partial" if valid_main_records(records) else "aborted", reason)

    def _finish(self, records: list, status: str, reason: str | None = None) -> None:
        ended = self._now()
        bluetooth = self._window.controller.output_bluetooth_guess
        timing_unverified = self._timing_unverified()
        quality = build_quality(records, timing_unverified, bluetooth)
        snapshot = self._settings_snapshot()
        items_per_block = self._window.items_per_block
        main = main_records(records)
        full_blocks = {b for b in {r.blockindex for r in main} if sum(1 for r in main if r.blockindex == b) == items_per_block}
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id,
            user_id=self.plan.user_id, status=status, planned_blocks=self.plan.block_count,
            completed_blocks=len(full_blocks), started_at=self._started_wall.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - self._started_wall).total_seconds()),
            allocation_score=allocation_score(records),
            allocation_score_basis="item_accuracy", quality=quality, trials_path=None,
            summary_path=None, settings_snapshot=snapshot, scoring_version=activity_config.SCORING_VERSION,
        )
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        low = None if not (timing_unverified or bluetooth) else True
        self.store.save_activity_result(
            session_date, result, to_common_trials(records, self.plan, low),
            to_common_summary(records, self.plan, quality, snapshot) if main else None,
        )
        self._save_scoring(session_date, records)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(records)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _save_scoring(self, session_date: str, records) -> None:
        """새 채점 체계의 원자료·자동 분류 기록(scoring.json). 실패해도 흐름을 막지 않는다."""
        from core.scoring.engine import load_config
        from core.scoring.hook import save_session_scoring
        from core.scoring.raw import flag_raw

        try:
            raw = flag_raw(records, load_config())
        except Exception as error:  # noqa: BLE001
            self.__dict__.setdefault("scoring_errors", []).append(f"cheonggi_baekgi: raw not built ({error})")
            return
        pack = {"id": "cheonggi_baekgi", "version": self._window.manifest.get("manifest_hash")}
        save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=pack)

    def _build_result_panel(self, records) -> QWidget:
        """결과 표(S9)는 result_panel()로 제공한다. 결과 공개 단계에서만 DailyFlow가 보여 준다."""
        from ui.cheonggi_baekgi.screens import ResultScreen

        panel = ResultScreen(self._window.texts["result_title"])
        panel.set_records(records)
        return panel

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session()  # controller.interrupt(): 여러 번 불러도 안전
        if not self._ended and self._started:
            records = list(self._window.controller.records)
            self._finish(records, "partial" if valid_main_records(records) else "aborted", "stopped before completion")


def register_cheonggi_baekgi(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None,
                             **runner_kwargs) -> None:
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table),
        lambda plan, services: CheonggiBaekgiRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
