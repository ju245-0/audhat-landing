"""voice_response(목소리 반응하기) 어댑터. 활동 폴더/코드명은 voice_reaction 그대로, 레지스트리 id는 voice_response.

활동 코드는 추가형 수정만 했다(워커 stop()/주입 인자, 창의 integrated 모드·stop_session()). 분량(문제 수 x 블록 수)은
활동 내부 상수의 모든 사본을 한 함수에서 함께 덮어쓴다.
공통 trial = 화자 전환 사건(문제 안의 발화 중 is_transition). 문제 번호는 item_index(1부터).
활동 기록에 없는 user_id/activity_id/day_session_id는 원본 파일을 고치지 않고 result.json과 별도 meta.json(session_id 키)에 채운다.
"""
from __future__ import annotations

import importlib
import json
import statistics
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable

from PyQt5.QtWidgets import QHeaderView, QTableWidget, QTableWidgetItem, QWidget

from activities.voice_reaction.config import IMPLAUSIBLE_MS

from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import volume_for

ACTIVITY_ID = "voice_response"
CLOCK_SOURCE = "perf_counter"
SCORING_VERSION = "vr-0.1"  # 활동 코드에 버전 문자열이 없어 통합 계층이 붙인다(분류 규칙을 바꾸면 올린다)
DUPLICATE_LABEL = "해석 불가(입력 중복 기록)"
OUTCOMES = ("Correct", "Incorrect", "Late_Correct", "Late_Incorrect", "Miss", "Out_of_window_Incorrect")

# ---------------------------------------------------------------- 순수 매핑/점수

def _get(obj, name):
    return obj[name] if isinstance(obj, dict) else getattr(obj, name)


def transition_events(events) -> list:
    return [e for e in events if _get(e, "is_transition") and _get(e, "primary_outcome") is not None]


def duplicate_input_suspected(presses) -> bool:
    """같은 문제·같은 발화에서 같은 키가 1ms 이내에 두 번 기록된 입력이 있으면 입력 중복 기록으로 본다."""
    groups: dict[tuple, list[float]] = {}
    for press in presses:
        key = (_get(press, "problem_index"), _get(press, "utterance_index"), _get(press, "key"))
        groups.setdefault(key, []).append(float(_get(press, "t_ms")))
    window = integration_config.VOICE_DUPLICATE_INPUT_MS
    for times in groups.values():
        times.sort()
        if any(b - a <= window for a, b in zip(times, times[1:])):
            return True
    return False


def false_alarm_count(events) -> int:
    """오경보: 화자가 바뀌지 않은 발화(첫 발화 포함)에서 누른 키 입력 수."""
    return sum(len(_get(e, "additional_errors")) for e in events if not _get(e, "is_transition"))


def allocation_score(events, duplicate: bool) -> float | None:
    """[가정] 공식 보류: 100 x 정반응 / (전환 사건 + 오경보). Late Correct는 분모에만 들어간다. 입력 중복 세션은 null."""
    transitions = transition_events(events)
    if duplicate or not transitions:
        return None
    correct = sum(1 for e in transitions if _get(e, "primary_outcome") == "Correct")
    return min(100.0, 100.0 * correct / (len(transitions) + false_alarm_count(events)))


def _press_dict(press) -> dict:
    return press if isinstance(press, dict) else press.to_dict()


def utterance_onsets(events, presses, gap_ms: float) -> dict[tuple[int, int], tuple[float, bool]]:
    """(문제, 발화) -> (문제 첫 발화 기준 onset ms, 실측 여부). 입력이 있으면 t_ms - rt_ms로 실측하고,
    없으면 앞 발화 길이와 간격(GAP_MS)을 누적한 추정값이다."""
    measured: dict[tuple[int, int], float] = {}
    for press in presses:
        p = _press_dict(press)
        measured.setdefault((p["problem_index"], p["utterance_index"]), p["t_ms"] - p["rt_ms"])
    result: dict[tuple[int, int], tuple[float, bool]] = {}
    by_problem: dict[int, list] = {}
    for event in events:
        by_problem.setdefault(_get(event, "problem_index"), []).append(event)
    for problem_index, group in by_problem.items():
        position = 0.0
        for utterance_index, event in enumerate(group):
            key = (problem_index, utterance_index)
            result[key] = (measured[key], True) if key in measured else (position, False)
            position += _get(event, "duration_ms") + gap_ms
    return result


def problem_dicts(events, presses, problems, gap_ms: float) -> list[dict]:
    """상담가 타임라인용 문제별 요약(발화, 화자, 정답 키, 결과, 입력). 원본 파일을 읽지 않아도 되게 요약에 담는다."""
    onsets = utterance_onsets(events, presses, gap_ms)
    press_map: dict[tuple[int, int], list[dict]] = {}
    for press in presses:
        p = _press_dict(press)
        press_map.setdefault((p["problem_index"], p["utterance_index"]), []).append(p)
    meta = {_get(p, "problem_index"): p for p in problems}
    out: dict[int, dict] = {}
    for event in events:
        problem_index = _get(event, "problem_index")
        problem = out.setdefault(problem_index, {
            "problem_index": problem_index, "script_id": _get(event, "script_id"),
            "reference_speaker": _get(meta[problem_index], "reference_speaker") if problem_index in meta else None,
            "utterances": []})
        utterance_index = len(problem["utterances"])
        onset, measured = onsets[(problem_index, utterance_index)]
        problem["utterances"].append({
            "index": utterance_index, "speaker": _get(event, "script_speaker"), "is_reference": _get(event, "is_reference"),
            "is_transition": _get(event, "is_transition"), "is_first": _get(event, "is_first"),
            "correct_key": _get(event, "correct_key"), "primary_outcome": _get(event, "primary_outcome"),
            "first_rt_ms": _get(event, "first_rt_ms"), "duration_ms": _get(event, "duration_ms"),
            "correct_rejection": _get(event, "correct_rejection"), "onset_ms": onset, "onset_measured": measured,
            "additional_errors": [e if isinstance(e, dict) else {"context": e.context, "key": e.key, "key_relation": e.key_relation}
                                  for e in _get(event, "additional_errors")],
            "presses": sorted(press_map.get((problem_index, utterance_index), []), key=lambda p: p["t_ms"]),
        })
    return [out[k] for k in sorted(out)]


def to_common_trials(events, presses, problems, plan: ActivityPlan, duplicate: bool, *, problems_per_block: int,
                     gap_ms: float) -> list[CommonTrial]:
    onsets = utterance_onsets(events, presses, gap_ms)
    press_map: dict[tuple[int, int], list[dict]] = {}
    for press in presses:
        p = _press_dict(press)
        press_map.setdefault((p["problem_index"], p["utterance_index"]), []).append(p)
    session_id = _get(events[0], "session_id") if events else ""
    seen: dict[int, int] = {}
    common = []
    trial_index = 0
    for event in events:
        problem_index = _get(event, "problem_index")
        utterance_index = seen.get(problem_index, 0)
        seen[problem_index] = utterance_index + 1
        outcome = _get(event, "primary_outcome")
        if not _get(event, "is_transition") or outcome is None:
            continue
        trial_index += 1
        key_presses = press_map.get((problem_index, utterance_index), [])
        onset, measured = onsets[(problem_index, utterance_index)]
        rt = _get(event, "first_rt_ms")
        implausible = bool(key_presses and key_presses[0]["rt_implausible"])
        common.append(CommonTrial(
            user_id=plan.user_id, session_id=session_id, day_session_id=plan.day_session_id, activity_id=ACTIVITY_ID,
            trial_index=trial_index, block_index=problem_index // problems_per_block + 1, item_index=problem_index + 1,
            stimulus_id=f"{_get(event, 'script_id')}:{utterance_index + 1}", difficulty_level=None,  # Late Correct 포함 난이도 없음
            condition={"script_id": _get(event, "script_id"), "utterance_index": utterance_index,
                       "speaker": _get(event, "script_speaker"), "prev_speaker": _get(event, "prev_speaker"),
                       "correct_key": _get(event, "correct_key"), "is_reference": _get(event, "is_reference")},
            stimulus_start_ms=None, stimulus_end_ms=None, signal_ms=None, response_start_ms=None, response_end_ms=None,
            key_events=[{"key": p["key"], "rt_ms": p["rt_ms"], "t_ms": p["t_ms"], "in_gap": p["in_gap"],
                         "pre_onset": p["pre_onset"], "rt_implausible": p["rt_implausible"]} for p in key_presses],
            score=100.0 if outcome == "Correct" else 0.0,  # 정반응만 분자. Late Correct는 0(분모에는 포함)
            outcome_label=outcome.lower(),
            response_delay_sec=None if rt is None else rt / 1000,
            trial_duration_sec=None, session_elapsed_sec=None,
            invalid=False, invalid_reason=None, low_confidence=True if (duplicate or implausible) else False,
            analysis_failed=False, scoring_version=SCORING_VERSION,
            detail={
                "primary_outcome": outcome, "first_rt_ms": rt, "late_correct": outcome == "Late_Correct",
                "additional_errors": [{"context": e.context, "key": e.key, "key_relation": e.key_relation}
                                      if not isinstance(e, dict) else e for e in _get(event, "additional_errors")],
                "duplicate_input": duplicate, "rt_implausible": implausible, "onset_in_problem_ms": onset,
                "onset_measured": measured, "tts_voice_id": _get(event, "tts_voice_id"),
                "duration_ms": _get(event, "duration_ms"), "clock_note": "시각은 문제의 첫 발화 onset 기준 상대값(ms)",
            },
        ))
    return common


def build_quality(events, presses, duplicate: bool) -> QualitySummary:
    transitions = transition_events(events)
    warnings = []
    if duplicate:
        warnings.append("같은 발화에서 같은 키가 1ms 이내에 중복 기록된 입력이 있어 반응시간·정확도·추가 오류를 해석할 수 없음(기록은 그대로 보존)")
    implausible = sum(1 for p in presses if _get(p, "rt_implausible"))
    if implausible:
        warnings.append(f"반응시간이 {IMPLAUSIBLE_MS:.0f}ms 미만인 입력 {implausible}건(발화 전 입력이거나 이전 발화에 대한 반응일 수 있음)")
    miss = sum(1 for e in transitions if _get(e, "primary_outcome") == "Miss")
    if transitions and miss / len(transitions) >= integration_config.VOICE_MISS_WARN_RATIO:
        warnings.append(f"화자 전환 {len(transitions)}회 중 {miss}회에서 입력이 없음(자리 이탈이나 키 입력 문제 확인)")
    low = sum(1 for e in transitions if duplicate or any(
        _get(p, "rt_implausible") for p in presses
        if _get(p, "problem_index") == _get(e, "problem_index")))
    return QualitySummary(total_trials=len(transitions), invalid_trials=0, low_confidence_trials=low,
                          analysis_failures=0, warnings=warnings)


def to_common_summary(events, presses, problems, plan: ActivityPlan, quality: QualitySummary, snapshot: dict,
                      duplicate: bool, *, problems_per_block: int, gap_ms: float) -> CommonSessionSummary:
    transitions = transition_events(events)
    counts = {name: sum(1 for e in transitions if _get(e, "primary_outcome") == name) for name in OUTCOMES}
    n = len(transitions)
    rts = [_get(e, "first_rt_ms") for e in transitions if _get(e, "primary_outcome") == "Correct" and _get(e, "first_rt_ms") is not None]
    non_transition = [e for e in events if not _get(e, "is_transition")]
    contexts: dict[str, int] = {}
    relations: dict[str, int] = {}
    for e in events:
        for err in _get(e, "additional_errors"):
            context = err["context"] if isinstance(err, dict) else err.context
            relation = err.get("key_relation") if isinstance(err, dict) else err.key_relation
            contexts[context] = contexts.get(context, 0) + 1
            if relation:
                relations[relation] = relations.get(relation, 0) + 1
    blocks = []
    for block_index in sorted({_get(e, "problem_index") // problems_per_block for e in transitions}):
        group = [e for e in transitions if _get(e, "problem_index") // problems_per_block == block_index]
        correct = sum(1 for e in group if _get(e, "primary_outcome") == "Correct")
        blocks.append(CommonBlockSummary(block_index + 1, None if duplicate else correct / len(group) * 100, len(group),
                                         {"correct": correct, "transitions": len(group)}))
    metrics = {
        "transition_count": n, "outcome_counts": counts,
        "accuracy": None if duplicate or not n else counts["Correct"] / n,
        "late_correct_rate": None if duplicate or not n else counts["Late_Correct"] / n,
        "miss_rate": None if not n else counts["Miss"] / n,
        "rt_correct_mean_ms": statistics.fmean(rts) if rts else None,
        "rt_correct_median_ms": statistics.median(rts) if rts else None, "rt_correct_n": len(rts),
        "additional_error_contexts": contexts, "additional_error_relations": relations,
        "correct_rejection_count": sum(1 for e in non_transition if _get(e, "correct_rejection")),
        "non_transition_count": len(non_transition), "false_alarm_count": false_alarm_count(events),
        "duplicate_input_suspected": duplicate, "problems": problem_dicts(events, presses, problems, gap_ms),
    }
    return CommonSessionSummary(ACTIVITY_ID, _get(events[0], "session_id") if events else "", plan.user_id, blocks,
                                metrics, quality, snapshot)


# ---------------------------------------------------------------- Runner

class VoiceResponseRunner(ActivityRunner):
    shows_input_dot = True  # F/J 반응 입력을 받는 활동

    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, sessions_dir=None,
                 now: Callable[[], datetime] = datetime.now, volume_table: dict | None = None,
                 window_kwargs: dict | None = None):
        super().__init__(plan)
        services.require("tts")
        self.volume = volume_for(ACTIVITY_ID, volume_table)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        self.problems_per_block = plan.trials_per_block or self.volume.items_per_block
        from activities.voice_reaction.config import SESSIONS_DIR
        from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow

        self.sessions_dir = Path(sessions_dir) if sessions_dir is not None else None
        self._source_root = self.sessions_dir if self.sessions_dir is not None else \
            Path(__file__).resolve().parents[3] / SESSIONS_DIR
        self._window = VoiceReactionWindow(
            tts=services.tts, user_id=plan.user_id, session_id=self.session_id, integrated=True,
            sessions_dir=None if self.sessions_dir is None else str(self.sessions_dir),
            block_count=plan.block_count, problems_per_block=self.problems_per_block, **(window_kwargs or {}))
        self.planned_items = self._window.planned_problems
        self.warnings: list[str] = [w for w in [self._window.shortfall_warning] if w]
        self._window.activity_completed.connect(self._on_completed)
        self._window.aborted.connect(self._on_window_aborted)
        self.connect_flow(self._window)

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()  # started_at = start() 호출 시각

    def _worker(self):
        return self._window.worker

    def _config_values(self):
        from activities.voice_reaction import config as vr_config

        return vr_config

    def _settings_snapshot(self, duplicate: bool) -> dict:
        cfg = self._config_values()
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "volume": self.plan_volume(self.volume), "planned_items": self.planned_items, "block_count": self.plan.block_count,
            "problems_per_block": self.problems_per_block, "clock_source": CLOCK_SOURCE,
            "mode": cfg.MODE, "gap_ms": cfg.GAP_MS, "normal_ms": cfg.NORMAL_MS, "window_ms": cfg.WINDOW_MS,
            "implausible_ms": cfg.IMPLAUSIBLE_MS, "duplicate_input_suspected": duplicate,
            "activity_folder": "voice_reaction", "source_session_dir": str(self._source_root / self.session_id),
        })
        return snapshot

    def _on_completed(self, events: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish("completed")

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        worker = self._worker()
        done = bool(worker is not None and transition_events(worker.events))
        self._finish("partial" if done else "aborted", reason)

    def _finish(self, status: str, reason: str | None = None) -> None:
        worker = self._worker()
        events = list(worker.events) if worker is not None else []
        presses = list(worker.presses) if worker is not None else []
        problems = list(worker.problems) if worker is not None else []
        gap_ms = self._config_values().GAP_MS
        duplicate = duplicate_input_suspected(presses)
        ended = self._now()
        quality = build_quality(events, presses, duplicate)
        snapshot = self._settings_snapshot(duplicate)
        completed_problems = len({_get(e, "problem_index") for e in events})
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id,
            user_id=self.plan.user_id, status=status, planned_blocks=self.plan.block_count,
            completed_blocks=completed_problems // self.problems_per_block, started_at=self._started_wall.isoformat(),
            ended_at=ended.isoformat(), duration_sec=max(0.0, (ended - self._started_wall).total_seconds()),
            allocation_score=allocation_score(events, duplicate), allocation_score_basis="provisional",
            quality=quality, trials_path=None, summary_path=None, settings_snapshot=snapshot,
            scoring_version=SCORING_VERSION,
        )
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        trials = to_common_trials(events, presses, problems, self.plan, duplicate,
                                  problems_per_block=self.problems_per_block, gap_ms=gap_ms)
        summary = to_common_summary(events, presses, problems, self.plan, quality, snapshot, duplicate,
                                    problems_per_block=self.problems_per_block, gap_ms=gap_ms) if events else None
        self.store.save_activity_result(session_date, result, trials, summary)
        self._save_scoring(session_date)
        self._write_meta(folder, snapshot, duplicate)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(trials)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _save_scoring(self, session_date: str) -> None:
        """새 채점 체계의 원자료·자동 분류 기록(scoring.json). 실패해도 흐름을 막지 않는다."""
        from core.scoring.engine import load_config
        from core.scoring.hook import save_session_scoring
        from core.scoring.raw import voice_raw

        worker = self._worker()
        if worker is None:
            return
        try:
            raw = voice_raw(worker.raw_problems, load_config())
            pack = {"id": "voice_reaction", "version": worker.manifest.hash()}
        except Exception as error:  # noqa: BLE001
            self.__dict__.setdefault("scoring_errors", []).append(f"voice_response: raw not built ({error})")
            return
        save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=pack)

    def _write_meta(self, folder: Path, snapshot: dict, duplicate: bool) -> None:
        """활동 원본 파일(presses.json 등)에 없는 식별자를 session_id 키의 별도 파일로 보관한다. 원본은 고치지 않는다."""
        meta = {self.session_id: {
            "session_id": self.session_id, "user_id": self.plan.user_id, "activity_id": ACTIVITY_ID,
            "day_session_id": self.plan.day_session_id, "activity_folder": "voice_reaction",
            "source_session_dir": snapshot["source_session_dir"], "duplicate_input_suspected": duplicate}}
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    def _build_result_panel(self, trials) -> QWidget:
        table = QTableWidget(len(trials), 4)
        table.setHorizontalHeaderLabels(["문제", "화자 전환", "결과", "반응시간"])
        labels = {"correct": "정답", "incorrect": "오답", "late_correct": "늦은 정답", "late_incorrect": "늦은 오답",
                  "miss": "입력 없음", "out_of_window_incorrect": "시간 밖 오답"}
        for row, trial in enumerate(trials):
            rt = trial.response_delay_sec
            values = [f"{trial.item_index}번", f"{trial.condition['speaker']}로 바뀜",
                      DUPLICATE_LABEL if trial.detail["duplicate_input"] else labels.get(trial.outcome_label, trial.outcome_label),
                      "-" if rt is None or trial.detail["duplicate_input"] else f"{rt * 1000:.0f}ms"]
            for column, value in enumerate(values):
                table.setItem(row, column, QTableWidgetItem(value))
        table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        return table

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session(int(integration_config.STOP_WAIT_SECONDS * 1000))  # 앱 전역 키 필터 제거 + 워커 중단
        if not self._ended and self._started:
            worker = self._worker()
            done = bool(worker is not None and transition_events(worker.events))
            self._finish("partial" if done else "aborted", "stopped before completion")


def register_voice_response(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None,
                            **runner_kwargs) -> None:
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table),
        lambda plan, services: VoiceResponseRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
