"""노래 속 단어 찾기 음원 팩 로더·검증."""
import copy
import json

import pytest

from activities.song_word.pack import PackNotFound, available_pack_ids, default_pack_id, load_pack
from core.scoring.engine import load_config

CFG = load_config()
GOOD = {"pack_id": "t", "version": "1", "duration_ms": 20000, "target_word": "놀이", "target_onsets_ms": [2000, 8000, 14000],
        "actual_count": 3, "verified": True, "audio_file": None}


def _write(tmp_path, meta, name="t"):
    folder = tmp_path / name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return tmp_path


def test_repository_dev_packs_load_and_are_marked_unverified():
    assert set(available_pack_ids()) >= {"dev_rabbit_play", "dev_placeholder"}
    rabbit = load_pack("dev_rabbit_play", CFG)
    assert rabbit.ok, rabbit.errors
    assert rabbit.audio_path is not None and rabbit.audio_path.name == "dev_rabbit_play.mp3" and rabbit.audio_path.is_file()
    assert rabbit.verified is False and rabbit.is_test_pack and rabbit.target_word == "토끼" and rabbit.version == "1"
    assert rabbit.target_onsets_ms == [8491, 21741, 22964, 26115, 34849] and rabbit.duration_ms == 41387 and rabbit.actual_count == 5
    assert "놀이" not in json.dumps(rabbit.meta, ensure_ascii=False)
    placeholder = load_pack("dev_placeholder", CFG)
    assert placeholder.ok and placeholder.audio_path is None and placeholder.placeholder and placeholder.is_test_pack
    assert default_pack_id() == "dev_rabbit_play"


def test_valid_pack_passes_with_identity(tmp_path):
    pack = load_pack("t", CFG, _write(tmp_path, GOOD))
    assert pack.ok and pack.warnings == [] and pack.verified and not pack.is_test_pack
    assert pack.identity() == {"id": "t", "version": "1", "verified": True, "placeholder": False}


@pytest.mark.parametrize(
    "timing_data",
    [
        [2000, 8000, 14000],
        {"target_onsets_ms": [2000, 8000, 14000]},
    ],
)
def test_pack_reads_target_times_from_a_separate_json_file(tmp_path, timing_data):
    root = _write(tmp_path, {key: value for key, value in GOOD.items() if key != "target_onsets_ms"} | {"timing_file": "timing.json"})
    (root / "t" / "timing.json").write_text(json.dumps(timing_data), encoding="utf-8")

    pack = load_pack("t", CFG, root)

    assert pack.ok and pack.target_onsets_ms == [2000, 8000, 14000]
    assert pack.meta["timing_file"] == "timing.json"


def test_pack_rejects_timing_files_outside_the_pack_folder(tmp_path):
    root = _write(tmp_path, {key: value for key, value in GOOD.items() if key != "target_onsets_ms"} | {"timing_file": "../timing.json"})

    pack = load_pack("t", CFG, root)

    assert not pack.ok and "timing_file이 팩 폴더 밖을 가리킴" in pack.errors


def test_song_word_capacity_uses_only_demo_packs_when_requested(tmp_path, monkeypatch):
    from activities.song_word.pack import load_playlist
    from core.integration import question_sets
    from core.integration.capacity import activity_capacity

    demo_root = _write(tmp_path / "demo", GOOD, name="demo_song")
    (demo_root / "demo_song" / "a.mp3").write_bytes(b"audio")
    monkeypatch.setattr(question_sets, "DEMO_SONG_WORD_PACK_ROOT", demo_root)

    assert activity_capacity("song_word", demo_mode=True) == len(load_playlist(CFG, demo_root)) == 1
    assert activity_capacity("song_word") == len(load_playlist(CFG)) == 1


@pytest.mark.parametrize("change,fragment", [
    ({"target_onsets_ms": [2000, -5, 14000]}, "0 이상"),
    ({"target_onsets_ms": [2000, 8000, 99999]}, "duration_ms"),
    ({"target_onsets_ms": [8000, 2000, 14000]}, "오름차순"),
    ({"target_onsets_ms": []}, "하나도 없음"),
    ({"actual_count": -1}, "정수"),
    ({"verified": "yes"}, "true/false"),
    ({"duration_ms": 0}, "0보다"),
    ({"audio_file": "missing.mp3"}, "음원 파일"),
    ({"audio_file": "../../../README.md"}, "음원 파일"),  # 팩 폴더 밖 경로는 읽지 않는다
])
def test_invalid_packs_report_a_reason_and_must_not_be_scored(tmp_path, change, fragment):
    pack = load_pack("t", CFG, _write(tmp_path, {**GOOD, **change}))
    assert not pack.ok and any(fragment in e for e in pack.errors), pack.errors


def test_missing_required_field_and_missing_pack(tmp_path):
    meta = copy.deepcopy(GOOD)
    del meta["target_word"]
    pack = load_pack("t", CFG, _write(tmp_path, meta))
    assert not pack.ok and "meta.json에 'target_word'가 없음" in pack.errors
    with pytest.raises(PackNotFound):
        load_pack("nope", CFG, tmp_path)


def test_old_non_target_fields_are_ignored_not_required(tmp_path):
    """비목표 기회는 더 이상 쓰지 않는다: 옛 팩에 남아 있어도 오류가 아니고, 없어도 된다."""
    old = {**GOOD, "nontarget_opportunities_ms": [2500, 5000], "nontarget_auto": {"step_ms": 1200}}
    pack = load_pack("t", CFG, _write(tmp_path, old))
    assert pack.ok and pack.warnings == [] and not hasattr(pack, "nontarget_opportunities_ms")


def test_count_mismatch_is_a_warning_and_null_config_skips_the_gap_check(tmp_path):
    assert load_pack("t", CFG, _write(tmp_path, {**GOOD, "actual_count": 4})).warnings == ["actual_count(4)가 target_onsets_ms 길이(3)와 다름"]
    null_cfg = copy.deepcopy(CFG)
    null_cfg["activities"]["song_word"]["response_window_ms"] = None
    close = {**GOOD, "target_onsets_ms": [2000, 2100, 14000]}
    pack = load_pack("t", null_cfg, _write(tmp_path, close))
    assert pack.ok and any("정답 간격 검사를 건너뜀" in w for w in pack.warnings)  # 점수는 config 쪽에서 "자료 부족"으로 처리된다


def test_two_targets_closer_than_hit_plus_late_warn_but_the_pack_stays_usable(tmp_path):
    reach = CFG["activities"]["song_word"]["response_window_ms"] + CFG["activities"]["song_word"]["late_hit"]["tolerance_ms"]  # 1500 (v2: 800 + 700)
    tight = load_pack("t", CFG, _write(tmp_path, {**GOOD, "target_onsets_ms": [2000, 2000 + reach - 1, 14000]}))
    assert tight.ok and any("범위가 겹침" in w and "1499" in w for w in tight.warnings), tight.warnings
    exact = load_pack("t", CFG, _write(tmp_path / "b", {**GOOD, "target_onsets_ms": [2000, 2000 + reach, 14000]}))
    assert exact.ok and not any("범위가 겹침" in w for w in exact.warnings)  # 간격이 hit+late와 같으면 겹치지 않는다
    wide = load_pack("t", CFG, _write(tmp_path / "c", GOOD))
    assert wide.warnings == []
    changed = copy.deepcopy(CFG)
    changed["activities"]["song_word"]["late_hit"]["tolerance_ms"] = 7000  # 범위 길이는 config에서만 바꾼다
    assert any("범위가 겹침" in w for w in load_pack("t", changed, _write(tmp_path / "d", GOOD)).warnings)


def test_the_repository_dev_pack_warns_only_for_the_closest_pair_which_the_safety_rule_shortens():
    rabbit = load_pack("dev_rabbit_play", CFG)
    overlap = [w for w in rabbit.warnings if "범위가 겹침" in w]
    assert rabbit.ok and len(overlap) == 1 and "21741" in overlap[0] and "22964" in overlap[0], rabbit.warnings  # v2: 간격 1223ms < 800+700. 분류는 안전 규칙이 처리한다
