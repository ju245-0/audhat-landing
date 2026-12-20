"""v2 반응 창: 목소리 반응하기·노래 속 단어 찾기 끝 +300ms, 단일 출처, 안전 규칙(창의 끝 <= 다음 자극 시작 - 마진), Python/JS 일치."""
import copy

import pytest

from activities.voice_reaction import config as voice_config
from activities.voice_reaction.attribution import ProblemAttributor
from core.scoring import classifiers as cl
from core.scoring.engine import load_config, song_word_params, window_params
from scoring_js import assert_same, js_engine
from test_voice_reaction import _problem

CFG = load_config()
VOICE = window_params(CFG, "voice_react")
SONG = song_word_params(CFG)


def test_windows_are_extended_by_300ms_and_margin_comes_from_config():
    assert VOICE == {"windowMs": 800, "lateEndMs": 1300, "marginMs": 200}  # v1: 800 / 1000
    assert (SONG["windowMs"], SONG["lateTolMs"], SONG["marginMs"], SONG["graceMs"]) == (800, 700, 200, 1500)  # v1: late +400
    assert CFG["activities"]["song_word"]["rt"]["implausible_ms"] if "implausible_ms" in CFG["activities"]["song_word"]["rt"] else True


def test_voice_activity_config_reads_the_single_source_instead_of_its_own_numbers():
    assert voice_config.NORMAL_MS == VOICE["windowMs"] and voice_config.WINDOW_MS == VOICE["lateEndMs"]
    assert voice_config.NEXT_TARGET_MARGIN_MS == VOICE["marginMs"]
    changed = copy.deepcopy(CFG)
    changed["activities"]["voice_react"]["response_window_ms"] = 1500
    assert window_params(changed, "voice_react")["lateEndMs"] == 1500  # yaml만 바꾸면 된다


# ------------------------------------------------------------------ 노래 속 단어 찾기
def _song(presses, targets, margin, window=800, tol=700):
    return {"windowMs": window, "lateTolMs": tol, "marginMs": margin, "targets": targets, "presses": presses, "durationMs": 30000,
            "reported": None, "actualCount": len(targets)}


def _res(inp):
    result = cl.song_word(CFG, inp)
    return [r["판정"] for r in result["rows"] if r["기회"] == "목표"], result


def test_song_late_end_is_700ms_after_the_hit_range():
    assert _res(_song([2000 + 1500], [2000, 20000], 200))[0] == ["LAT", "OMI"]  # 800 + 700 = 1500, 경계 포함
    assert _res(_song([2000 + 1501], [2000, 20000], 200))[0] == ["OMI", "OMI"]
    assert _res(_song([2000 + 800], [2000, 20000], 200))[0] == ["HIT", "OMI"]


def test_song_early_response_before_the_target_is_still_an_extra_input():
    labels, result = _res(_song([1500], [2000, 20000], 200))
    assert labels == ["OMI", "OMI"] and result["counts"]["COM"] == 1  # 앞쪽 하한은 그대로


def test_song_window_never_extends_past_next_target_minus_margin():
    targets = [2000, 3000, 20000]  # 간격 1000ms < 800 + 700
    # 첫 정답의 창 끝 = 3000 - 200 = 2800. 3300은 두 번째 정답의 hit(RT 300)이다. 앞 정답의 늦은 반응(RT 1300)이 아니다.
    labels, result = _res(_song([3300], targets, 200))
    assert labels == ["OMI", "HIT", "OMI"] and result["counts"]["COM"] == 0
    # 2800은 첫 정답의 창 끝(경계 포함). 창 전체가 hit 범위 안으로 줄었으므로 late 구간은 없고 hit이다.
    assert _res(_song([2800], targets, 200))[0] == ["HIT", "OMI", "OMI"]
    # 2801(첫 정답 창 밖, 두 번째 정답보다 일찍)은 추가 입력이다. 앞 정답의 late로 세지 않는다.
    labels, result = _res(_song([2801], targets, 200))
    assert labels == ["OMI", "OMI", "OMI"] and result["counts"]["COM"] == 1
    assert any("정답 범위 단축" in n for n in result["notes"])


def test_song_without_margin_keeps_the_v1_behaviour():
    targets = [2000, 3000, 20000]
    labels, _ = _res(_song([3300], targets, None))
    assert labels == ["LAT", "OMI", "OMI"]  # 마진이 없으면(v1) 입력은 아직 처리되지 않은 가장 이른 정답에 배정 -> 다음 정답에 대한 반응이 앞 정답의 late로 잡힌다(안전 규칙이 막는 상황)


# ------------------------------------------------------------------ 목소리 반응하기
def _voice(presses, utterances, margin, window=800, late=1300):
    return {"windowMs": window, "lateEndMs": late, "marginMs": margin, "utterances": utterances, "presses": presses, "refSpeaker": "A"}


UTT = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 4400}, {"spk": "B", "t": 9000}]


def _voice_rows(inp):
    result = cl.voice_react(CFG, inp)
    return {r["발화"]: r["판정"] for r in result["rows"] if isinstance(r["발화"], int)}, result


def test_voice_late_end_is_1300ms_after_the_utterance_start():
    utt = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 9000}]
    assert _voice_rows(_voice([{"key": "J", "t": 3000 + 1300}], utt, 200))[0][2] == "LAT"
    assert _voice_rows(_voice([{"key": "J", "t": 3000 + 1301}], utt, 200))[0][2] == "OMI"


def test_voice_window_never_extends_past_next_utterance_minus_margin():
    # 두 번째 발화(3000)의 창 끝 = min(1300, 4400 - 200 - 3000 = 1200) = 1200. 1250ms는 v1 규칙이면 늦은 정반응이다.
    capped, result = _voice_rows(_voice([{"key": "J", "t": 4250}], UTT, 200))
    assert capped[2] == "OMI" and "1200 ms 초과 입력은 OMI + 기록" in str(result["rows"][1]["비고"])
    uncapped, _ = _voice_rows(_voice([{"key": "J", "t": 4250}], UTT, None))
    assert uncapped[2] == "LAT"  # 마진이 없으면 v1 동작
    assert _voice_rows(_voice([{"key": "J", "t": 4200}], UTT, 200))[0][2] == "LAT"  # 경계(1200)는 포함


def test_python_and_js_agree_on_the_window_extension_and_the_safety_rule():
    js = js_engine()
    cases = [_song([3300], [2000, 3000, 20000], 200), _song([2800], [2000, 3000, 20000], 200), _song([2801], [2000, 3000, 20000], 200),
             _song([3500], [2000, 20000], 200), _song([3300], [2000, 3000, 20000], None)]
    for inp in cases:
        assert_same(cl.song_word(CFG, inp), js.with_cfg("songWord", inp))
    for presses in ([{"key": "J", "t": 4250}], [{"key": "J", "t": 4200}], [{"key": "J", "t": 3900}, {"key": "F", "t": 5000}]):
        for margin in (200, None):
            inp = _voice(presses, UTT, margin)
            assert_same(cl.voice_react(CFG, inp), js.with_cfg("voiceReact", inp))


def test_live_voice_attribution_applies_the_same_safety_rule():
    onsets = [0.0, 1.2, 2.4, 3.6]  # 발화 간격 1.2초: 세 번째 발화의 창 끝 = 1200 - 200 = 1000ms
    a = ProblemAttributor("S", 0, _problem(), onsets)
    a.record_press("J", 2.4 + 1.1)  # 1100ms: 다음 발화(3.6) 전이라 이 발화로 귀속되지만 창 끝(1000ms) 밖
    assert a.finalize()[2].primary_outcome == "Out_of_window_Incorrect"
    b = ProblemAttributor("S", 0, _problem(), onsets)
    b.record_press("J", 2.4 + 0.95)
    assert b.finalize()[2].primary_outcome == "Late_Correct"  # 800 < 950 <= 1000
    c = ProblemAttributor("S", 0, _problem(), [0.0, 2.5, 5.0, 7.5])
    c.record_press("J", 5.0 + 1.25)
    assert c.finalize()[2].primary_outcome == "Late_Correct"  # 간격이 충분하면 1300ms까지 늦은 정반응
