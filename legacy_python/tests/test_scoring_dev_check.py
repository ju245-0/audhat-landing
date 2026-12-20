"""개발용 기록 저장(검증) 화면: 활동별 예시 입력의 분류·점수, JS 엔진과의 일치, 개발 모드에서만 보이는지."""
import json

import pytest
from PyQt5.QtWidgets import QApplication

from core.scoring.dev_check import ACT_ORDER, SAMPLES, compute, is_dev_mode, parse_inputs
from core.scoring.engine import load_config
from core.scoring.js_engine import compare_classifier

CFG = load_config()
_APP = QApplication.instance() or QApplication([])


def _counts(aid):
    return compute(CFG, aid, SAMPLES[aid])["evaluation"]


def test_voice_react_sample_classification():
    ev = _counts("voice_react")
    assert ev["counts"] == {"HIT": 1, "LAT": 1, "WRG": 0, "OMI": 1, "COM": 1, "INP": 0}
    autos = {r["label"].split("·")[1].strip().split()[1]: r["auto"] for r in ev["rows"]}
    assert [r["auto"] for r in ev["rows"]] == ["정상 거부", "HIT", "COM", "LAT", "OMI", "정상 거부"]
    assert ev["rt"]["median"] == pytest.approx(700.0) and ev["score"]["S"] is not None  # HIT 500, LAT 900 -> 중앙값 700


def test_song_word_sample_classification_and_report():
    ev = _counts("song_word")
    assert ev["counts"] == {"HIT": 1, "LAT": 2, "OMI": 2, "COM": 3, "UNA": 0, "INP": 0, "CNT": 1}  # 추가 입력 3: 2000(정답보다 일찍), 6100, 15200(범위 밖)
    assert ev["report_extra"]["R"] == 4 and ev["report_extra"]["N"] == 5 and ev["report_extra"]["size"] == pytest.approx(0.2)
    assert ev["insufficient"] is None and ev["score"]["S"] is not None  # config에 임시값(800/400)이 들어 있어 점수가 계산된다
    import copy

    null_cfg = copy.deepcopy(CFG)
    null_cfg["activities"]["song_word"]["response_window_ms"] = None  # 다시 null이 되면 점수를 계산하지 않는다
    null_ev = compute(null_cfg, "song_word", SAMPLES["song_word"])["evaluation"]
    assert null_ev["score"] is None and null_ev["insufficient"].startswith("자료 부족")


def test_flag_game_sample_classification():
    ev = _counts("flag_game")
    assert {k: ev["counts"][k] for k in ("SHT", "INS", "NEG", "WRG", "EXT", "NRS", "TDL", "자기수정")} == {
        "SHT": 1, "INS": 0, "NEG": 0, "WRG": 1, "EXT": 1, "NRS": 1, "TDL": 1, "자기수정": 0}
    assert ev["n"] == 2 + 1 + 2 + 1 + 1 + 2 + 3  # 모든 문항의 지시가 기회로 센다(정렬 실패로 빠지는 문항이 없다)
    assert ev["flag_metrics"]["items"] == 7 and ev["flag_metrics"]["correct"] == 4
    assert ev["score"]["S"] == pytest.approx(100 * 4 / 7, abs=0.06)  # 활동 점수 = 정답 문항 수 / 전체 문항 수


def test_repeat_say_sample_has_one_hold_and_records_latency_only():
    ev = _counts("repeat_say")
    assert ev["holds"] == [3] and ev["counts"]["STT"] == 1 and ev["counts"]["DEL"] >= 1
    assert ev["rt"]["record_only"] and ev["score"]["rt_penalty"] is None


def test_memory_answer_sample_classification():
    ev = _counts("memory_answer")
    assert [r["auto"] for r in ev["rows"]] == ["정답", "WRG", "NRS", "WRG", "정답"]
    assert ev["counts"] == {"HIT": 2, "WRG": 2, "NRS": 1}
    assert {e["attr"] for e in ev["errors"] if e["code"] == "WRG"} == {"inference"}  # 질문 유형(추론)에 맞는 가중치 행을 쓴다
    assert "발음 유사(태그만)" in ev["rows"][1]["note"] and "상담가 검토" in ev["rows"][3]["note"]


@pytest.mark.parametrize("aid", ACT_ORDER)
def test_python_classifier_matches_the_js_engine_for_every_sample(aid):
    assert compare_classifier(CFG, aid, parse_inputs(aid, SAMPLES[aid])) == []


def test_dev_mode_switch_and_window_visibility(tmp_path, monkeypatch):
    from ui.dev import scoring_check_window as window_module

    assert not is_dev_mode(["x.py"], {}) and is_dev_mode(["x.py", "--dev"], {}) and is_dev_mode(["x.py"], {"AUDHAT_DEV": "1"})
    monkeypatch.delenv("AUDHAT_DEV", raising=False)
    monkeypatch.setattr("sys.argv", ["x.py"])
    assert window_module.open_if_dev() is None  # 개발 모드가 아니면 열리지 않는다
    monkeypatch.setattr(window_module, "SAVE_DIR", tmp_path / "dev_save")
    window = window_module.ScoringCheckWindow()
    try:
        assert list(window.activity_tabs) == list(ACT_ORDER) and window.tabs.count() == 5
        tab = window.activity_tabs["voice_react"]
        assert tab.counts.text().startswith("원자료 건수: HIT 1") and "점" not in tab.counts.text()
        tab.compare()
        assert tab.compare_label.text() == "JS 엔진과 결과가 같음"
        song = window.activity_tabs["song_word"]
        assert "참고용" in song.score.text()  # 임시값이 config에 들어 있어 점수 계산됨(null이면 자료 부족)
        path = tab.save()
        assert json.loads(path.read_text(encoding="utf-8"))[0]["test"] is True and path.is_relative_to(tmp_path)
    finally:
        window.close()


def test_counselor_dev_button_is_hidden_outside_dev_mode(tmp_path, monkeypatch):
    from core.integration.bootstrap import build_registry, build_report_service
    from core.integration.storage import IntegrationStore
    from ui.counselor.main_window import CounselorMainWindow

    store = IntegrationStore(tmp_path / "d", tmp_path / "n", tmp_path / "r")
    service = build_report_service(build_registry(store=store), store)
    monkeypatch.setattr("sys.argv", ["x.py"])
    monkeypatch.delenv("AUDHAT_DEV", raising=False)
    win = CounselorMainWindow("nobody", None, service=service)
    try:
        assert not win.dev_check_button.isVisibleTo(win)
    finally:
        win.close()
    monkeypatch.setenv("AUDHAT_DEV", "1")
    win = CounselorMainWindow("nobody", None, service=service)
    try:
        assert win.dev_check_button.isVisibleTo(win)
    finally:
        win.close()
