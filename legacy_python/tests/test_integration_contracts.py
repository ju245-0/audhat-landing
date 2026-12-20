import dataclasses
import json

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication, QWidget

from core.integration import config as integration_config
from core.integration.contracts import (
    ActivityManifest,
    ActivityPlan,
    ActivitySessionResult,
    MetricSpec,
    QualitySummary,
    canonical_activity_id,
)
from core.integration.manifests import build_all_manifests, build_manifest
from core.integration.messages import MessageCatalog
from core.integration.registry import ActivityRegistry, build_default_registry
from core.integration.runner import ActivityRunner
from core.integration.services import build_services
from core.integration.volume import (
    PROBES,
    VolumeError,
    check_feasibility,
    volume_for,
)

_APP = QApplication.instance() or QApplication([])

ACTIVE_IDS = ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response"]
PROTOTYPE = {"dictation": (2, 3), "voice_response": (2, 1), "recall_answer": (1, 2), "cheonggi_baekgi": (4, 2)}


def test_prototype_volume_values_and_derived_numbers():
    for activity_id, (items, blocks) in PROTOTYPE.items():
        volume = volume_for(activity_id)
        assert (volume.items_per_block, volume.blocks) == (items, blocks)
        assert volume.total_items == items * blocks
        assert volume.block_weight == pytest.approx(10 / blocks)
    assert volume_for("cheonggi_baekgi").practice_items == 2
    assert volume_for("dictation").block_weight == pytest.approx(3.3333, abs=1e-3)
    assert volume_for("recall_answer").item_unit == "story"  # 이야기 1개(질문 2개 포함) x 블록 2개


def test_blocks_min_max_default_to_blocks_and_can_be_overridden():
    fixed = volume_for("dictation")
    assert (fixed.blocks_min, fixed.blocks_max) == (3, 3)
    flexible = volume_for("dictation", {"dictation": {"items_per_block": 2, "blocks": 3, "blocks_min": 2, "blocks_max": 4}})
    assert (flexible.blocks_min, flexible.blocks_max) == (2, 4)


@pytest.mark.parametrize(
    "table, message",
    [
        ({"dictation": {"items_per_block": 0, "blocks": 3}}, "items_per_block"),
        ({"dictation": {"items_per_block": 2, "blocks": "3"}}, "blocks"),
        ({"dictation": {"items_per_block": 2, "blocks": 3, "blocks_min": 4}}, "blocks_min"),
        ({"dictation": {"items_per_block": 2, "blocks": 3, "bogus": 1}}, "unknown"),
        ({"dictation": {"items_per_block": 2, "blocks": 3, "practice_items": -1}}, "practice_items"),
    ],
)
def test_invalid_volume_gives_a_clear_error(table, message):
    with pytest.raises(VolumeError, match=message):
        volume_for("dictation", table)


def test_missing_activity_volume_is_reported():
    with pytest.raises(VolumeError, match="not configured"):
        volume_for("voice_response", {"dictation": {"items_per_block": 2, "blocks": 3}})


def test_manifest_block_spec_follows_the_single_volume_config():
    changed = dict(integration_config.ACTIVITY_VOLUME, dictation={"items_per_block": 3, "blocks": 2})
    manifest = build_manifest("dictation", changed)

    assert manifest.block_spec.trials_per_block == 3
    assert manifest.block_spec.blocks_range == (2, 2)
    assert manifest.block_spec.block_weight == pytest.approx(5.0)
    assert manifest.block_spec.est_block_seconds == pytest.approx(3 * integration_config.EST_ITEM_SECONDS["dictation"])
    assert manifest.block_spec.est_session_seconds == pytest.approx(manifest.block_spec.est_block_seconds * 2)


def test_recall_estimate_is_defined_per_block_including_story_playback():
    manifest = build_manifest("recall_answer")

    assert manifest.block_spec.est_block_seconds == integration_config.EST_BLOCK_SECONDS_OVERRIDE["recall_answer"]
    assert manifest.block_spec.est_session_seconds == manifest.block_spec.est_block_seconds * 2


def test_manifests_have_required_fields_and_replay_is_always_false():
    manifests = build_all_manifests()

    assert set(manifests) == set(ACTIVE_IDS) | {"song_word"}
    for manifest in manifests.values():
        assert manifest.replay_allowed is False
        for field in dataclasses.fields(ActivityManifest):
            assert hasattr(manifest, field.name)
    assert manifests["cheonggi_baekgi"].main_domain is None and manifests["voice_response"].main_domain is None
    assert manifests["dictation"].main_domain == "청각 기억" and manifests["dictation"].uses_stt
    assert manifests["recall_answer"].main_domain == "청각-언어 기억·재현" and not manifests["recall_answer"].uses_mic
    assert manifests["song_word"].enabled is False
    assert [m.display_name for m in manifests.values() if m.activity_id != "song_word"] == [
        "받아 말하기", "기억하고 답변하기", "지시키 누르기", "목소리 반응하기"]


def test_replay_allowed_true_is_rejected():
    manifest = build_manifest("dictation")

    with pytest.raises(ValueError, match="replay"):
        dataclasses.replace(manifest, replay_allowed=True)


def test_aliases_resolve_to_canonical_ids():
    assert canonical_activity_id("listen_and_answer") == "recall_answer"
    assert canonical_activity_id("flag") == "cheonggi_baekgi"
    assert canonical_activity_id("voice_reaction") == "voice_response"
    assert canonical_activity_id("dictation") == "dictation"
    with pytest.raises(ValueError, match="alias"):
        dataclasses.replace(build_manifest("voice_response"), activity_id="voice_reaction")


class _Runner(ActivityRunner):
    def __init__(self, plan):
        super().__init__(plan)
        self.stop_calls = 0
        self.start_calls = 0
        self._widget = QWidget()

    def widget(self):
        return self._widget

    def _do_start(self):
        self.start_calls += 1

    def _do_stop(self):
        self.stop_calls += 1


def _plan(activity_id="dictation"):
    return ActivityPlan(activity_id, "DAY1", "u1", 1, 3)


def test_registry_registers_looks_up_by_alias_and_creates_runners():
    registry = ActivityRegistry()
    registry.register(build_manifest("voice_response"), lambda plan, services: _Runner(plan))
    registry.register(build_manifest("song_word"))

    assert registry.get("voice_reaction").manifest.activity_id == "voice_response"
    assert [m.activity_id for m in registry.list()] == ["voice_response"]  # 비활성은 목록에서 제외
    assert [m.activity_id for m in registry.list(include_disabled=True)] == ["voice_response", "song_word"]
    runner = registry.create(_plan("voice_reaction"), build_services())
    assert isinstance(runner, ActivityRunner)
    with pytest.raises(ValueError, match="not enabled"):
        registry.create(_plan("song_word"), build_services())
    with pytest.raises(ValueError, match="already registered"):
        registry.register(build_manifest("voice_response"), lambda plan, services: _Runner(plan))
    with pytest.raises(ValueError, match="runner_factory"):
        registry.register(build_manifest("dictation"))
    with pytest.raises(KeyError):
        registry.get("no_such_activity")


def test_default_registry_only_holds_the_disabled_song_word_placeholder():
    registry = build_default_registry()

    assert registry.list() == []
    assert [m.activity_id for m in registry.list(include_disabled=True)] == ["song_word"]
    assert registry.get("song_word").manifest.display_name == "노래 속 단어 찾기"


def test_runner_stop_is_idempotent_and_stopped_signal_fires_once():
    runner = _Runner(_plan())
    stopped = []
    runner.stopped.connect(lambda: stopped.append(1))

    runner.stop()  # 시작 전에도 안전
    runner.stop()
    runner.start()  # 정지 뒤 시작 무시
    QCoreApplication.processEvents()

    assert runner.stop_calls == 1 and runner.start_calls == 0 and len(stopped) == 1


def test_runner_stop_still_signals_when_cleanup_fails():
    class Failing(_Runner):
        def _do_stop(self):
            raise RuntimeError("device busy")

    runner = Failing(_plan())
    stopped = []
    runner.stopped.connect(lambda: stopped.append(1))

    with pytest.raises(RuntimeError):
        runner.stop()
    runner.stop()  # 두 번째 호출은 아무 일도 하지 않는다
    assert len(stopped) == 1


def test_runner_finished_or_aborted_fires_only_once():
    runner = _Runner(_plan())
    events = []
    runner.finished.connect(lambda r: events.append(("finished", r)))
    runner.aborted.connect(lambda reason: events.append(("aborted", reason)))
    result = ActivitySessionResult(
        "dictation", "S1", "DAY1", "u1", "completed", 3, 3, "2026-10-08T10:00:00", "2026-10-08T10:05:00", 300.0, 82.5,
        "word_match_rate", QualitySummary(total_trials=6), None, None, {"blocks": 3}, "v2")

    runner.emit_finished(result)
    runner.emit_aborted("late")
    runner.emit_finished(result)

    assert [e[0] for e in events] == ["finished"]


def test_session_result_roundtrips_through_json_and_validates_status():
    quality = QualitySummary(total_trials=8, invalid_trials=1, low_confidence_trials=None, warnings=["x"])
    result = ActivitySessionResult(
        "voice_response", "S2", "DAY1", "u1", "partial", 1, 0, "a", "b", 12.5, None, "provisional", quality,
        "t.json", "s.json", {"clock_source": "perf_counter"}, "vr-1")
    restored = ActivitySessionResult.from_dict(json.loads(json.dumps(result.to_dict())))

    assert restored == result and restored.quality.low_confidence_trials is None
    with pytest.raises(ValueError, match="status"):
        dataclasses.replace(result, status="finished")


def test_metric_spec_grade_is_validated():
    MetricSpec("acc", "정확도", None, "main", None, ("overview",), "자체 설계")
    with pytest.raises(ValueError, match="grade"):
        MetricSpec("acc", "정확도", None, "great", None, (), "")


def test_message_catalog_falls_back_to_default_and_formats(tmp_path):
    catalog = MessageCatalog()

    assert catalog.end("dictation", "받아 말하기") == "받아 말하기를 마쳤습니다. 수고하셨습니다."
    assert catalog.end("x", "책") == "책을 마쳤습니다. 수고하셨습니다."  # 받침 있는 이름은 '을'
    assert catalog.start("cheonggi_baekgi", "지시키 누르기") == "지시키 누르기를 시작할게요."
    assert "6" in catalog.block_feedback("cheonggi_baekgi", 6)
    assert catalog.invalid_notice("voice_response")
    assert "지시키 누르기" in catalog.start("cheonggi_baekgi", "지시키 누르기")
    custom = tmp_path / "m.json"
    custom.write_text(json.dumps({"default": {"start": "s", "end": "e", "block_feedback": ["b"], "invalid_notice": "i"},
                                  "x": {"end": "custom end"}}), encoding="utf-8")
    custom_catalog = MessageCatalog(custom)
    assert custom_catalog.end("x", "A") == "custom end" and custom_catalog.start("x", "A") == "s"
    custom.write_text(json.dumps({"default": {"start": "s"}}), encoding="utf-8")
    with pytest.raises(ValueError, match="missing"):
        MessageCatalog(custom)


def test_service_container_requires_only_what_an_activity_asks_for():
    services = build_services(tts=object())

    services.require("tts")
    with pytest.raises(RuntimeError, match="stt"):
        services.require("tts", "stt")
    assert services.messages is not None and services.design_tokens is not None


def test_feasibility_passes_for_the_current_data_including_cheonggi(monkeypatch):
    from cheonggi_baekgi_helpers import make_manifest

    monkeypatch.setattr("activities.cheonggi_baekgi.manifest.load_manifest", lambda *a, **k: make_manifest())
    report = check_feasibility()

    assert report.ok, report.errors
    assert report.unchecked == []  # 4개 활동 모두 실현 가능성 검사 대상


def test_cheonggi_feasibility_reports_missing_manifest_and_impossible_volume(monkeypatch):
    from cheonggi_baekgi_helpers import make_manifest

    def missing(*a, **k):
        raise FileNotFoundError("manifest not found")

    monkeypatch.setattr("activities.cheonggi_baekgi.manifest.load_manifest", missing)
    report = check_feasibility(probes={"cheonggi_baekgi": PROBES["cheonggi_baekgi"]})
    assert not report.ok and "manifest is missing" in report.errors[0]

    monkeypatch.setattr("activities.cheonggi_baekgi.manifest.load_manifest", lambda *a, **k: make_manifest())
    table = dict(integration_config.ACTIVITY_VOLUME, cheonggi_baekgi={"items_per_block": 40, "blocks": 6, "practice_items": 2})
    report = check_feasibility(table, probes={"cheonggi_baekgi": PROBES["cheonggi_baekgi"]})
    assert not report.ok and any("cannot be built" in e for e in report.errors)


@pytest.mark.parametrize(
    "activity_id, table, expected",
    [
        ("dictation", {"items_per_block": 10, "blocks": 3}, "20 sentences"),
        ("voice_response", {"items_per_block": 2, "blocks": 2}, "scripts available"),
        ("recall_answer", {"items_per_block": 1, "blocks": 6}, "stories available"),
    ],
)
def test_infeasible_volume_reports_a_clear_error(activity_id, table, expected):
    volume_table = dict(integration_config.ACTIVITY_VOLUME, **{activity_id: table})
    report = check_feasibility(volume_table, probes={k: v for k, v in PROBES.items() if k == activity_id})

    assert not report.ok and any(expected in error for error in report.errors)
    with pytest.raises(VolumeError):
        report.raise_if_failed()


def test_planner_and_small_n_constants_live_in_the_integration_config():
    assert integration_config.RANK_RATIOS == [4, 4, 3, 2] and integration_config.SPARE_SHARE == 2
    assert integration_config.PREFERENCE_ADJUSTS_VOLUME is False and integration_config.PERSONALIZATION_ENABLED is False
    assert integration_config.DAILY_ACTIVITY_COUNT == 3 and integration_config.CYCLE_DAYS == 7
    assert integration_config.SMALL_N_NOTICE_THRESHOLD == 10


@pytest.mark.parametrize(
    "name, particle",
    [("받아 말하기", "를"), ("기억하고 답변하기", "를"), ("지시키 누르기", "를"), ("목소리 반응하기", "를"),
     ("노래 속 단어 찾기", "를"), ("책", "을"), ("활동", "을"), ("ABC", "를"), ("", "를")],
)
def test_object_particle_is_chosen_by_final_consonant(name, particle):
    from core.integration.korean import eul_reul, with_object_particle

    assert eul_reul(name) == particle
    assert with_object_particle(name) == f"{name}{particle}"


def test_assumed_values_are_collected_in_one_place():
    for name in integration_config.ASSUMED_VALUES:
        assert hasattr(integration_config, name), name
    assert integration_config.MESSAGES_ARE_ASSUMED is True


def test_common_trial_schema_fields_and_roundtrip():
    from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial

    names = {f.name for f in dataclasses.fields(CommonTrial)}
    required = """user_id session_id day_session_id activity_id trial_index block_index item_index stimulus_id
    difficulty_level condition stimulus_start_ms stimulus_end_ms signal_ms response_start_ms response_end_ms key_events
    score outcome_label response_delay_sec trial_duration_sec session_elapsed_sec invalid invalid_reason
    low_confidence analysis_failed scoring_version detail""".split()
    assert set(required) == names

    trial = CommonTrial("u", "s", "d", "dictation", 1, 1, score=87.5, low_confidence=None, detail={"x": 1})
    assert CommonTrial.from_dict(json.loads(json.dumps(trial.to_dict()))) == trial
    with pytest.raises(ValueError, match="score"):
        CommonTrial("u", "s", "d", "dictation", 1, 1, score=120)

    summary = CommonSessionSummary("dictation", "s", "u", blocks=[CommonBlockSummary(1, 80.0, 2, {"m": 1})],
                                   quality=QualitySummary(total_trials=2, low_confidence_trials=None),
                                   settings_snapshot={"clock_source": "perf_counter"})
    assert CommonSessionSummary.from_dict(json.loads(json.dumps(summary.to_dict()))) == summary
