"""v2 노래 팩 형식: Suno 곡 + 사용자의 단어 시작 시각 도구 출력(가사 단어별 시작 시각)을 그대로 받는다."""
import json
import shutil

import pytest

from activities.song_word import pack as sp
from core.scoring.engine import load_config

CFG = load_config()


def make(tmp_path, meta, timing, name="newsong"):
    folder = tmp_path / name
    folder.mkdir(parents=True)
    (folder / "meta.json").write_text(json.dumps({"pack_id": name, "version": "1", "verified": True, "timing_file": "words.json", **meta}, ensure_ascii=False), encoding="utf-8")
    (folder / "words.json").write_text(json.dumps(timing, ensure_ascii=False), encoding="utf-8")
    return tmp_path


WORDS_S = {"duration_ms": 60000, "words": [
    {"word": "파란", "start": 1.0}, {"word": "사과가", "start": 3.58}, {"word": "빨간", "start": 5.0}, {"word": "사자", "start": 7.2},
    {"word": "사과를", "start": 20.5}, {"word": "하늘", "start": 30.0}, {"word": "사과.", "start": 41.25}]}


def test_words_file_in_seconds_gives_target_onsets_actual_count_and_similar_words(tmp_path):
    root = make(tmp_path, {"target_word": "사과", "similar_words": ["사자"], "bpm": 100, "lyrics": "파란 사과가 ..."}, WORDS_S)
    p = sp.load_pack("newsong", CFG, root)
    assert p.ok, p.errors
    assert p.target_onsets_ms == [3580.0, 20500.0, 41250.0] and p.actual_count == 3 and p.duration_ms == 60000
    assert p.similar_onsets_ms == [7200.0] and p.bpm == 100 and p.similar_words == ["사자"] and p.lyrics.startswith("파란")
    assert p.target_onsets_by_word == {"사과": [3580.0, 20500.0, 41250.0]}


def test_two_target_words_for_the_higher_levels_are_merged_and_kept_per_word(tmp_path):
    words = {"duration_ms": 60000, "words": [{"word": "고래", "onset_ms": 3000}, {"word": "바다", "onset_ms": 9000}, {"word": "고래가", "onset_ms": 15000}, {"word": "바다를", "onset_ms": 33000}]}
    root = make(tmp_path, {"target_word": "고래", "target_words": ["고래", "바다"]}, words)
    p = sp.load_pack("newsong", CFG, root)
    assert p.ok and p.target_onsets_ms == [3000, 9000, 15000, 33000] and p.actual_count == 4
    assert p.target_onsets_by_word == {"고래": [3000, 15000], "바다": [9000, 33000]} and p.target_words == ["고래", "바다"]


def test_words_file_as_a_plain_list_and_explicit_time_unit(tmp_path):
    words = [{"word": "사과", "start": 3580}, {"word": "사과가", "start": 10360}]  # 단위를 meta가 밀리초로 못 박았다
    root = make(tmp_path, {"target_word": "사과", "duration_ms": 20000, "timing_unit": "ms"}, words)
    p = sp.load_pack("newsong", CFG, root)
    assert p.ok and p.target_onsets_ms == [3580, 10360]


def test_bad_word_entries_are_reported_instead_of_scored(tmp_path):
    root = make(tmp_path, {"target_word": "사과", "duration_ms": 20000}, [{"word": "사과"}])
    p = sp.load_pack("newsong", CFG, root)
    assert not p.ok and any("시작 시각" in e for e in p.errors)
    root2 = make(tmp_path / "b", {"duration_ms": 20000}, [{"word": "사과", "start": 1.0}])
    assert any("target_word" in e for e in sp.load_pack("newsong", CFG, root2).errors)


def test_old_format_packs_still_load(tmp_path):
    src = sp.REPO_ROOT / "demo_content" / "song_word" / "apple_like"
    root = tmp_path / "packs"
    shutil.copytree(src, root / "apple_like")
    p = sp.load_pack("apple_like", CFG, root)
    assert p.ok and len(p.target_onsets_ms) == 6 and p.target_words == ["사과"]


def test_close_targets_warn_with_the_v2_safety_rule(tmp_path):
    words = {"duration_ms": 30000, "words": [{"word": "사과", "onset_ms": 5000}, {"word": "사과", "onset_ms": 5900}]}
    p = sp.load_pack("newsong", CFG, make(tmp_path, {"target_word": "사과"}, words))
    assert p.ok and any("범위가 겹침" in w for w in p.warnings)
