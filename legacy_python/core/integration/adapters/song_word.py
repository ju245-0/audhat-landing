"""song_word(노래 속 단어 찾기) 어댑터. 목소리 반응하기·지시키 누르기와 같은 방식으로 ActivityRunner에 감싼다.

- 음원 팩(audio_packs/song_word/<pack_id>/)을 읽고 검증한다. 검증에 실패한 팩은 점수를 계산하지 않고 이유를 기록한다.
- 반응 창·늦은 구간 폭·graceMs는 config에서 읽는다(임시값이면 기록과 화면에 "임시값(미확정)"으로 표시).
- verified: false(검증 전) 팩의 기록도 일반 기록으로 집계하고, 화면에는 "검증 전"이라고만 표시한다(경고 문구, 문항 비고, 곡 낮은 신뢰 표지).
- 실시간 입력 자료와 사후 보고 자료는 분리해 저장한다(scoring.json의 raw.input.presses / raw.report). 정답 횟수는 보고 제출 뒤에야 쓰인다.
- 분류는 엔진이 자동으로 한다. 상담가 정정은 별도 파일(scoring_corrections.json)에 쌓인다.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable

from PyQt5.QtWidgets import QHeaderView, QTableWidget, QTableWidgetItem, QWidget

from activities.song_word.pack import SongPack, load_playlist
from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import volume_for
from core.scoring.engine import config_info, load_config, song_word_params
from core.scoring.hook import save_session_scoring
from core.scoring.raw import song_raw
from core.scoring.session import evaluate
from ui.song_word.song_word_window import DEFAULT_GRACE_MS, SongWordWindow

ACTIVITY_ID = "song_word"
CLOCK_SOURCE = "perf_counter"
SCORING_VERSION = "sw-0.2"  # 0.2: 정답 hit/late/miss + 추가 입력 규칙(비목표 기회·정상 거부 없음)
TEMPORARY_NOTICE = "반응 창 길이와 늦은 구간 폭이 임시값(미확정)입니다"
OUTCOME_SCORE = {"HIT": 100.0, "LAT": 50.0, "OMI": 0.0, "추가 입력": 0.0}  # LAT = late_weight(0.5)만큼 인정
OUTCOME_LABEL = {"HIT": "hit", "LAT": "lat", "OMI": "omi", "추가 입력": "extra"}


class SongWordRunner(ActivityRunner):
    """문제 1개 = 노래 1곡(반응 + 사후 보고). 블록 수와 블록당 문제 수는 ACTIVITY_VOLUME에서 온다(plan.block_count / trials_per_block).
    곡은 audio_packs/song_word/ 의 팩에서 순서대로 가져오고, 팩이 모자라면 되풀이한다(경고를 남긴다)."""

    shows_input_dot = True  # Space 반응을 입력하는 활동

    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, now: Callable[[], datetime] = datetime.now,
                 pack_id: str | None = None, pack_root: Path | None = None, window_kwargs: dict | None = None, cfg: dict | None = None,
                 volume_table: dict | None = None):
        super().__init__(plan)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.cfg = cfg or load_config()
        self.params = song_word_params(self.cfg)
        if pack_root is None and (plan.settings_snapshot or {}).get("demo_mode"):
            from core.integration import question_sets

            pack_root = question_sets.DEMO_SONG_WORD_PACK_ROOT
        self.packs: list[SongPack] = load_playlist(self.cfg, pack_root, pack_id)
        self.pack: SongPack = self.packs[0]
        self.volume = volume_for(ACTIVITY_ID, volume_table)
        self.problems_per_block = plan.trials_per_block or self.volume.items_per_block
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self.evaluation: dict | None = None
        self.evaluations: list[dict | None] = []
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        total = plan.block_count * self.problems_per_block
        kwargs = dict(window_kwargs or {})
        grace = kwargs.pop("grace_ms", self.params["graceMs"] if self.params["graceMs"] is not None else DEFAULT_GRACE_MS)
        kwargs.pop("speak", None)
        tts = getattr(services, "tts", None)
        if tts is not None and "cue_speaker" not in kwargs:
            kwargs["cue_speaker"] = tts.speak  # 곡마다 시작 전에 "제시어는 ...입니다."(시스템 음성)
        self._window = SongWordWindow(self.packs, grace_ms=grace, audio_player=kwargs.pop("audio_player", None),
                                      blocks=plan.block_count, problems_per_block=self.problems_per_block, **kwargs)
        self.planned_items = self._window.planned_problems
        self.warnings: list[str] = [w for w in [self._window.shortfall_warning] if w]  # 곡이 모자라면 실행 전에 경고하고 가능한 만큼만 출제
        self.warnings += [w for p in self._used_packs() for w in p.warnings if "범위가 겹침" in w]  # 두 정답 간격이 hit+late 범위보다 짧은 곡
        self._window.activity_completed.connect(self._on_completed)
        self._window.aborted.connect(self._on_window_aborted)
        self.connect_flow(self._window)

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        self._started_wall = self._now()  # started_at = start() 호출 시각

    # ------------------------------------------------------------ 결과 만들기
    def _used_packs(self) -> list[SongPack]:
        return [self._window.pack_for(i) for i in range(self._window.planned_problems)]

    def _settings_snapshot(self) -> dict:
        used = self._used_packs()
        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "pack": self.pack.identity(), "target_word": self.pack.target_word,
            "packs": [p.identity() for p in used], "planned_items": self.planned_items,
            "volume": self.plan_volume(self.volume), "problems_per_block": self.problems_per_block,
            "config": config_info(self.cfg),
            "window_ms": self.params["windowMs"], "late_tol_ms": self.params["lateTolMs"], "margin_ms": self.params.get("marginMs"), "grace_ms": self.params["graceMs"],
            "response_window_temporary": self.params["response_window_temporary"], "late_tolerance_temporary": self.params["late_tolerance_temporary"],
            "temporary": bool(self.params["response_window_temporary"] or self.params["late_tolerance_temporary"]),
            "clock_source": CLOCK_SOURCE, "pack_errors": [e for p in used for e in p.errors],
            "pack_warnings": [w for p in used for w in p.warnings] + list(self.warnings),
        })
        return snapshot

    def _on_completed(self, results: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish("completed", results)

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        partial = self._window.partial_results()
        self._finish("partial" if any(not r["skipped"] for r in partial) else "aborted", partial, reason)

    def _warnings(self, evs: list, snapshot: dict) -> list[str]:
        warnings = list(self.warnings)
        if snapshot["temporary"]:
            warnings.append(TEMPORARY_NOTICE)
        for pack in self._used_packs():
            if not pack.verified:
                warnings.append(f"검증 전 음원 팩: {pack.pack_id}")
            if pack.placeholder:
                warnings.append("임시 값, 점수 의미 없음")
            warnings += [f"음원 팩 검증 실패: {e}" for e in pack.errors]
        for ev in evs:
            if not ev:
                continue
            warnings += ev["quality"]["notes"]
            if ev["insufficient"]:
                warnings.append(ev["insufficient"])
            flags = ev["quality"]["flags"]
            if flags.get("INP"):
                warnings.append(f"입력·장치 오류(INP) {flags['INP']}건은 점수에서 제외")
            if flags.get("UNA"):
                warnings.append(f"Space가 아닌 키 입력(UNA) {flags['UNA']}건은 점수에서 제외")
        return list(dict.fromkeys(warnings))

    def _evaluate(self, results: list) -> tuple[list, list]:
        """곡마다 따로 채점한다. (원자료 목록, 채점 결과 목록) - 건너뛴 곡은 None."""
        raws, evs = [], []
        for entry in results:
            if entry["skipped"] or entry["report"] is None:
                raws.append(None)
                evs.append(None)
                continue
            raw = song_raw(entry["pack"], self.params, entry["presses"], entry["report"])
            raws.append(raw)
            evs.append(evaluate(self.cfg, {"config_activity": "song_word", "activity_id": ACTIVITY_ID, "raw": raw}))
        return raws, evs

    def _finish(self, status: str, results: list | None, reason: str | None = None) -> None:
        ended = self._now()
        results = list(results or [])
        snapshot = self._settings_snapshot()
        raws, evs = self._evaluate(results)
        self.evaluations = evs
        self.evaluation = next((ev for ev in evs if ev), None)
        trials = self._common_trials(results, evs)
        quality = QualitySummary(total_trials=len(trials), invalid_trials=0, low_confidence_trials=None, analysis_failures=0,
                                 warnings=self._warnings(evs, snapshot))
        scores = [ev["score"]["S"] for ev in evs if ev and ev["score"]]
        score = sum(scores) / len(scores) if scores else None
        done_problems = sum(1 for r in results)
        completed_blocks = done_problems // self.problems_per_block if status != "completed" else self._window.blocks
        result = ActivitySessionResult(
            activity_id=ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id, user_id=self.plan.user_id,
            status=status, planned_blocks=self.plan.block_count, completed_blocks=completed_blocks,
            started_at=self._started_wall.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - self._started_wall).total_seconds()), allocation_score=score,
            allocation_score_basis="activity_summary_score", quality=quality, trials_path=None, summary_path=None,
            settings_snapshot=snapshot, scoring_version=SCORING_VERSION)
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        summary = self._summary(results, evs, quality, snapshot, score) if any(evs) else None
        self.store.save_activity_result(session_date, result, trials, summary)
        self._save_scoring(session_date, results, raws)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(results, evs)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _save_scoring(self, session_date: str, results: list, raws: list) -> None:
        """곡마다 채점 기록 1개를 같은 세션 폴더에 저장한다: 1번째 곡 = scoring.json, n번째 곡 = scoring_n.json.
        건너뛴 곡은 기록이 없으므로 번호는 채점된 곡끼리 이어서 붙인다."""
        part = 0
        for entry, raw in zip(results, raws):
            if raw is None:
                continue
            part += 1
            save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=entry["pack"].identity(), part=part)

    def _common_trials(self, results: list, evs: list) -> list[CommonTrial]:
        parts = [{"problem_index": i, "pack": {**entry["pack"].identity(), "pack_id": entry["pack"].pack_id,
                                               "target_word": entry["pack"].target_word}, "ev": ev, "tags": list(entry.get("tags", []))}
                 for i, (entry, ev) in enumerate(zip(results, evs)) if ev]
        return trials_from_evaluations(user_id=self.plan.user_id, session_id=self.session_id, day_session_id=self.plan.day_session_id,
                                       problems_per_block=self.problems_per_block, parts=parts)

    def _summary(self, results: list, evs: list, quality: QualitySummary, snapshot: dict, score) -> CommonSessionSummary:
        blocks, metrics = summary_from_evaluations(evs, self.problems_per_block, self._window.blocks, len(results))
        return CommonSessionSummary(ACTIVITY_ID, self.session_id, self.plan.user_id, blocks, metrics, quality, snapshot)

    def _build_result_panel(self, results: list, evs: list) -> QWidget:
        """결과 표: 곡마다 정답(목표 단어)과 추가 입력의 결과(결과 확인하기를 누른 뒤에만 보인다)."""
        rows = []
        for entry, ev in zip(results, evs):
            for r in (ev["rows"] if ev else []):
                if not r.get("excluded"):
                    rows.append((entry["pack"].title or entry["pack"].pack_id, r))
        table = QTableWidget(len(rows), 4)
        table.setHorizontalHeaderLabels(["곡", "구분", "시각", "결과"])
        names = {"HIT": "제때 눌렀어요", "LAT": "조금 늦게 눌렀어요", "OMI": "누르지 않았어요", "추가 입력": "추가로 눌렀어요"}
        for r, (title, row) in enumerate(rows):
            kind = "목표 단어" if row["item"].startswith("T") else "추가 입력"
            for c, text in enumerate((title, kind, f"{float(row['item'][1:]) / 1000:.1f}초", names.get(row["auto"], row["auto"]))):
                table.setItem(r, c, QTableWidgetItem(text))
        table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        return table

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        self._window.stop_session(int(integration_config.STOP_WAIT_SECONDS * 1000))
        if not self._ended and self._started:
            partial = self._window.partial_results()
            self._finish("partial" if any(not r["skipped"] for r in partial) else "aborted", partial, "stopped before completion")


# ------------------------------------------------------------------ 채점 결과 -> 공통 기록 (실행 직후와 지난 기록 다시 계산이 같이 쓴다)
def trials_from_evaluations(*, user_id: str, session_id: str, day_session_id, problems_per_block: int, parts: list[dict]) -> list[CommonTrial]:
    """parts: [{"problem_index", "pack": {"pack_id", "target_word", "verified", ...}, "ev": 곡 하나의 evaluate() 결과, "tags"}]
    정답(목표 단어) 하나와 추가 입력 하나가 각각 trial 1개다(비목표 기회는 없다)."""
    out: list[CommonTrial] = []
    for part in parts:
        pack, ev = part["pack"], part["ev"]
        problem_index = part["problem_index"]
        block = problem_index // problems_per_block + 1
        for row in ev["rows"]:
            if row.get("excluded"):
                continue
            kind = "target" if row["item"].startswith("T") else "extra"
            out.append(CommonTrial(
                user_id=user_id, session_id=session_id, day_session_id=day_session_id, activity_id=ACTIVITY_ID,
                trial_index=len(out) + 1, block_index=block, item_index=problem_index + 1, stimulus_id=f"{pack['pack_id']}:{row['item']}",
                difficulty_level=None,
                condition={"opportunity": kind, "onset_ms": float(row["item"][1:]), "target_word": pack.get("target_word"),
                           "pack_id": pack["pack_id"]},
                stimulus_start_ms=float(row["item"][1:]), response_start_ms=None, score=OUTCOME_SCORE.get(row["auto"]),
                outcome_label=OUTCOME_LABEL.get(row["auto"], row["auto"]),
                response_delay_sec=None if row["rt"] is None else row["rt"] / 1000, scoring_version=SCORING_VERSION,
                low_confidence=None if pack.get("verified") else True,
                detail={"auto": row["auto"], "input": row["input"], "note": row["note"],
                        "pack": {k: pack.get(k) for k in ("id", "version", "verified", "placeholder") if k in pack},
                        "tags": list(part.get("tags", []))}))
    return out


def _median(values: list) -> float | None:
    import statistics

    return statistics.median(values) if values else None


def summary_from_evaluations(evs: list, problems_per_block: int, block_count: int, song_count: int) -> tuple[list[CommonBlockSummary], dict]:
    """블록별 요약과 세션 지표. 정답률(활동 점수)은 곡별 정답률의 평균, 보고 정확도·hit/late 반응시간은 따로 둔다."""
    total = {"HIT": 0, "LAT": 0, "OMI": 0, "COM": 0}
    blocks = []
    for block in range(1, block_count + 1):
        counts = {key: 0 for key in total}
        block_scores, n_trials = [], 0
        for i, ev in enumerate(evs):
            if ev is None or i // problems_per_block + 1 != block:
                continue
            for key in counts:
                counts[key] += ev["counts"].get(key, 0)
            n_trials += len([r for r in ev["rows"] if not r.get("excluded")])
            if ev["score"]:
                block_scores.append(ev["score"]["S"])
        if n_trials:
            blocks.append(CommonBlockSummary(block, sum(block_scores) / len(block_scores) if block_scores else None, n_trials, {"counts": counts}))
        for key in total:
            total[key] += counts[key]
    targets = total["HIT"] + total["LAT"] + total["OMI"]
    done = [ev for ev in evs if ev]
    first = done[0]
    song_metrics = [ev["song_metrics"] for ev in done]
    metrics = {"counts": total, "targets": targets, "extra_inputs": total["COM"],
               "hit_rate": total["HIT"] / targets if targets else None, "late_rate": total["LAT"] / targets if targets else None,
               "omission_rate": total["OMI"] / targets if targets else None,
               "accuracy": [m["accuracy"] for m in song_metrics],
               "report_accuracy": [m["report_accuracy"] for m in song_metrics],
               "rt_hit_median": _median([m["rt_hit_median"] for m in song_metrics if m["rt_hit_median"] is not None]),
               "rt_late_median": _median([m["rt_late_median"] for m in song_metrics if m["rt_late_median"] is not None]),
               "report": first["report_extra"], "reports": [ev["report_extra"] for ev in done], "rt": first["rt"],
               "insufficient": first["insufficient"], "songs": song_count}
    return blocks, metrics


def rescore_loaded(loaded, folder, cfg: dict | None = None):
    """지난 기록을 현재 채점 규칙으로 다시 계산해 loaded(결과·기록·요약)를 바꾼다. 원자료(scoring.json)가 없으면 그대로 둔다.
    저장된 파일은 건드리지 않는다(볼 때마다 원자료에서 다시 계산한다)."""
    from core.scoring import records

    cfg = cfg or load_config()
    parts_found = records.load_records(folder)
    if not parts_found:
        return loaded
    result = loaded.result
    snap = result.settings_snapshot or {}
    per_block = int((snap.get("volume") or {}).get("items_per_block") or snap.get("problems_per_block") or 1)
    parts, evs = [], []
    for part, record in parts_found:
        ev = evaluate(cfg, record, records.effective_corrections(records.load_correction_log(folder, part)))
        evs.append(ev)
        info = record["raw"].get("pack") or {}
        parts.append({"problem_index": part - 1, "pack": {**info, "pack_id": info.get("id", "")}, "ev": ev, "tags": []})
    loaded.trials = trials_from_evaluations(user_id=result.user_id, session_id=result.session_id, day_session_id=result.day_session_id,
                                            problems_per_block=per_block, parts=parts)
    scores = [ev["score"]["S"] for ev in evs if ev["score"]]
    result.allocation_score = sum(scores) / len(scores) if scores else None
    result.scoring_version = SCORING_VERSION
    if loaded.summary is not None and evs:
        blocks, metrics = summary_from_evaluations(evs, per_block, max(result.planned_blocks or 1, 1), len(evs))
        loaded.summary.blocks, loaded.summary.metrics = blocks, metrics
    return loaded


def register_song_word(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None, *, daily_plan: bool = False,
                       **runner_kwargs) -> None:
    """daily_plan=False: 매니페스트는 비활성이라 오늘의 활동 선정에 들어가지 않지만 러너·상담가 어댑터는 쓸 수 있다."""
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table, enabled=daily_plan),
        lambda plan, services: SongWordRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
